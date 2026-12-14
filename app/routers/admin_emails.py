"""Super Admin › Email: email automatiche, registro invii, storico per utente e invio manuale."""
from datetime import timedelta
from html import escape

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..core.clock import utc_now
from ..core.dependencies import require_superadmin, is_admin_user
from ..database import get_db
from ..models import EmailLog, User
from ..services import email as mail
from ..services.email_history import RECONSTRUCTED
from ..services.platform_settings import set_platform_setting
from .admin_helpers import _activity, _require_perm, _setting_value

router = APIRouter(prefix="/api/admin/emails", tags=["admin"])

MAX_GROUP = 500
STATUS_LABELS = {"sent": "Inviata", "failed": "Non inviata", "skipped": "Spenta"}


# ---------------------------------------------------------------- esempi per anteprima e prova
def _sample(kind: str):
    """Chiama la vera funzione di invio con dati di esempio (dentro capture_emails non parte nulla)."""
    to, base = "esempio@girofacile.it", "https://girofacile.it"
    samples = {
        "welcome": lambda: mail.send_welcome(to, "luca.esposito", "Trasporti Esposito S.r.l.", 14, base + "/dashboard"),
        "billing_notice": lambda: mail._send(to, "La prova gratuita sta per terminare", mail._base_template(
            "<p>La prova termina entro tre giorni. Non è previsto alcun addebito automatico.</p>"
            f'<p><a href="{base}/dashboard">Apri GiroFacile</a></p>'), kind="billing_notice"),
        "ticket_resolved": lambda: mail.send_ticket_resolved(to, {"id": 214, "oggetto": "Import clienti da Excel",
                                                                  "admin_note": "Abbiamo corretto il file: ora l’import funziona."}),
        "password_reset": lambda: mail.send_password_reset(to, "Luca", base + "/reset-password?token=esempio"),
        "password_changed": lambda: mail.send_password_changed_notice(to, "Luca"),
        "collaborator_invitation": lambda: mail.send_collaborator_invitation(to, "Giulia Bianchi", "Trasporti Esposito S.r.l.", base + "/collaboratore/attiva?token=esempio"),
        "driver_invitation": lambda: mail.send_driver_invitation(to, "Marco Rossi", "Trasporti Esposito S.r.l.", base + "/driver/setup?token=esempio", "Luca Esposito"),
        "agent_invitation": lambda: mail.send_agent_invitation(to, "Anna Verdi", "Trasporti Esposito S.r.l.", base + "/agent/setup?token=esempio", "Luca Esposito"),
        "route_assigned": lambda: mail.send_driver_route_assigned(to, "Marco Rossi", "Trasporti Esposito S.r.l.", "Napoli centro · mattina",
                                                                   "15/12/2026", "07:30", 14, 62.4, base + "/driver"),
        "new_registration": lambda: mail.send_new_company_registration(to, "0142", "Trasporti Esposito S.r.l.", "info@trasportiesposito.it", "luca.esposito", "business"),
        "new_paying_customer": lambda: mail.send_new_paying_customer(to, "0142", "Trasporti Esposito S.r.l.", "info@trasportiesposito.it", "business", 59.0),
        "system_error": lambda: mail.send_system_error_alert(to, {"id": 87, "severity": "high", "company_name": "Trasporti Esposito S.r.l.",
                                                                 "action": "Calcolo giro", "method": "POST", "path": "/api/routes/optimize",
                                                                 "error_type": "TimeoutError", "error_message": "Il calcolo ha superato il tempo massimo"}),
        "admin_collaborator_invitation": lambda: mail.send_superadmin_collaborator_invitation(to, "Giulia Bianchi", "••••••••", "Ticket, Errori sistema"),
    }
    if kind not in samples:
        raise HTTPException(404, "Email automatica non trovata")
    with mail.capture_emails() as box:
        samples[kind]()
    return box[0]


def _admin_address(db: Session, superadmin: dict) -> str:
    address = _setting_value(db, "error_notification_email", "") or mail.smtp_config()["from"]
    if "@" not in (address or ""):
        raise HTTPException(400, "Imposta prima l’«Email notifiche errori» in Piattaforma: la prova arriva lì")
    return address


# ---------------------------------------------------------------- email automatiche
@router.get("/overview")
def overview(db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_emails")
    since = utc_now() - timedelta(days=30)
    counts = dict(db.query(EmailLog.kind, func.count()).filter(EmailLog.created_at >= since, EmailLog.status == "sent")
                  .group_by(EmailLog.kind).all())
    by_status = dict(db.query(EmailLog.status, func.count()).filter(EmailLog.created_at >= since).group_by(EmailLog.status).all())
    off = mail.disabled_kinds(db)
    automatic = [{"kind": k, **{f: v for f, v in info.items() if f != "store"}, "locked": bool(info.get("locked")),
                  "enabled": k not in off, "sent_30d": counts.get(k, 0)} for k, info in mail.EMAIL_KINDS.items()]
    return {"stats": {"sent": by_status.get("sent", 0), "failed": by_status.get("failed", 0),
                      "manual": counts.get("manual", 0), "enabled": sum(a["enabled"] for a in automatic), "total": len(automatic)},
            "automatic": automatic}


@router.put("/automatic/{kind}")
def toggle_automatic(kind: str, payload: dict, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "send_emails")
    info = mail.EMAIL_KINDS.get(kind)
    if not info:
        raise HTTPException(404, "Email automatica non trovata")
    if info.get("locked"):
        raise HTTPException(400, "Questa email serve per la sicurezza o per l’accesso: resta sempre attiva")
    off = mail.disabled_kinds(db)
    enabled = payload.get("enabled") is True
    off.discard(kind) if enabled else off.add(kind)
    set_platform_setting(db, mail.DISABLED_SETTING, ",".join(sorted(off)))
    _activity(db, superadmin.get("username"), "email_automatic_toggled", f"Email «{info['name']}» {'accesa' if enabled else 'spenta'}")
    db.commit()
    return {"kind": kind, "enabled": enabled}


@router.get("/automatic/{kind}/preview")
def preview_automatic(kind: str, superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_emails")
    sample = _sample(kind)
    return {"subject": sample["subject"], "html": sample["html"]}


@router.post("/automatic/{kind}/test")
def test_automatic(kind: str, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "send_emails")
    sample, to = _sample(kind), _admin_address(db, superadmin)
    if not mail._send(to, "[Prova] " + sample["subject"], sample["html"], kind="test", sent_by=superadmin.get("username")):
        raise HTTPException(502, "Invio non riuscito: controlla le impostazioni SMTP (dettagli in Errori sistema)")
    return {"ok": True, "to": to}


# ---------------------------------------------------------------- registro invii
def _row(r: EmailLog) -> dict:
    return {"id": r.id, "created_at": r.created_at.isoformat() if r.created_at else None, "kind": r.kind,
            "kind_label": mail.kind_label(r.kind), "automatic": r.kind in mail.EMAIL_KINDS, "to": r.to_email,
            "subject": r.subject, "status": r.status, "status_label": STATUS_LABELS.get(r.status, r.status),
            "error": r.error, "user_id": r.user_id, "sent_by": r.sent_by, "has_body": bool(r.html_body),
            "reconstructed": r.sent_by == RECONSTRUCTED}


@router.get("/log")
def log(q: str = "", kind: str = "", status: str = "", limit: int = 50, offset: int = 0,
        db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_emails")
    query = db.query(EmailLog)
    if q.strip():
        like = f"%{q.strip()[:100]}%"
        query = query.filter(or_(EmailLog.to_email.ilike(like), EmailLog.subject.ilike(like)))
    if kind == "automatic":
        query = query.filter(EmailLog.kind.in_(list(mail.EMAIL_KINDS)))
    elif kind:
        query = query.filter(EmailLog.kind == kind)
    if status:
        query = query.filter(EmailLog.status == status)
    total = query.count()
    limit, offset = max(1, min(limit, 200)), max(0, offset)
    rows = query.order_by(EmailLog.created_at.desc(), EmailLog.id.desc()).offset(offset).limit(limit).all()
    return {"total": total, "items": [_row(r) for r in rows]}


@router.get("/log/{log_id}")
def log_detail(log_id: int, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_emails")
    row = db.get(EmailLog, log_id)
    if not row:
        raise HTTPException(404, "Email non trovata")
    return {**_row(row), "html": row.html_body}


@router.post("/log/{log_id}/resend")
def resend(log_id: int, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "send_emails")
    row = db.get(EmailLog, log_id)
    if not row:
        raise HTTPException(404, "Email non trovata")
    if not row.html_body:
        raise HTTPException(400, "Questa email contiene un link personale e non si può reinviare: rifai l’operazione da cui parte")
    ok = mail._send(row.to_email, row.subject, row.html_body, kind=row.kind, user_id=row.user_id, sent_by=superadmin.get("username"))
    _activity(db, superadmin.get("username"), "email_resent", f"Email #{row.id} reinviata a {row.to_email}")
    db.commit()
    if not ok:
        raise HTTPException(502, "Invio non riuscito: controlla le impostazioni SMTP (dettagli in Errori sistema)")
    return {"ok": True}


# ---------------------------------------------------------------- utenti
def _addresses(u: User) -> list:
    return sorted({a.strip().lower() for a in (u.email, u.company_email) if a and "@" in a})


def _user_card(u: User) -> dict:
    return {"id": u.id, "company_name": u.company_name or u.username, "username": u.username,
            "email": u.company_email or u.email or "", "addresses": _addresses(u),
            "customer_code": f"{u.customer_number:04d}" if u.customer_number is not None else "",
            "plan": u.plan, "plan_status": u.plan_status,
            "trial_ends_at": u.trial_ends_at.isoformat() if u.trial_ends_at else None}


def _companies(db: Session):
    return [u for u in db.query(User).order_by(User.created_at.desc()).all() if not is_admin_user(u)]


@router.get("/users")
def users(q: str = "", db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_emails")
    text = q.strip().lower()
    found = [u for u in _companies(db) if not text or any(text in (v or "").lower() for v in
             (u.company_name, u.username, u.email, u.company_email, f"{u.customer_number:04d}" if u.customer_number is not None else ""))]
    return [_user_card(u) for u in found[:30]]


@router.get("/users/{user_id}")
def user_history(user_id: int, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_emails")
    u = db.get(User, user_id)
    if not u or is_admin_user(u):
        raise HTTPException(404, "Utente non trovato")
    addresses = _addresses(u)
    cond = EmailLog.user_id == u.id
    if addresses:
        cond = or_(cond, func.lower(EmailLog.to_email).in_(addresses))
    rows = db.query(EmailLog).filter(cond).order_by(EmailLog.created_at.desc(), EmailLog.id.desc()).limit(200).all()
    return {"user": _user_card(u), "history": [_row(r) for r in rows],
            "failed": sum(r.status == "failed" for r in rows)}


# ---------------------------------------------------------------- invio manuale
def _presets(u: User | None, db: Session) -> list:
    name = (u.company_name or u.username) if u else "{azienda}"
    days = 14
    if u and u.trial_ends_at:
        days = max(0, (u.trial_ends_at.date() - utc_now().date()).days)
    app = (_setting_value(db, "main_domain", "") or "https://girofacile.it").rstrip("/") + "/dashboard"
    return [
        {"key": "free", "name": "Email libera (scrivi tu)", "subject": "", "body": ""},
        {"key": "welcome", "name": "Benvenuto", "subject": "Benvenuto in GiroFacile",
         "body": f"Ciao,\nbenvenuto in GiroFacile! L’account di {name} è pronto.\n\nPuoi iniziare da qui: {app}\n\n"
                 "Se ti serve una mano per i primi passi, rispondi a questa email."},
        {"key": "trial_expiring", "name": "Prova in scadenza", "subject": "La tua prova gratuita sta per terminare",
         "body": f"Ciao,\nla prova gratuita di GiroFacile per {name} termina tra {days} giorni.\n\n"
                 f"Per continuare senza interruzioni scegli il piano dalla pagina Piani: {app}\n\n"
                 "Nessun addebito automatico: decidi tu."},
        {"key": "trial_ended", "name": "Prova terminata", "subject": "La prova gratuita è terminata",
         "body": f"Ciao,\nla prova gratuita di GiroFacile per {name} è terminata. I tuoi dati restano salvati.\n\n"
                 f"Per riprendere a pianificare i giri scegli un piano: {app}"},
        {"key": "help", "name": "Ti serve una mano?", "subject": "Ti serve una mano con GiroFacile?",
         "body": "Ciao,\nho visto che hai iniziato a usare GiroFacile. Se vuoi ti aiuto io a caricare clienti e mezzi "
                 "e a pianificare il primo giro, anche con una breve chiamata.\n\nRispondi pure a questa email."},
    ]


def _render_manual(body: str, subject: str, db: Session, u: User | None = None) -> str:
    def fill(text):
        if u:
            text = text.replace("{azienda}", u.company_name or u.username).replace("{utente}", u.username)
        return text
    paragraphs = [p for p in fill(body or "").replace("\r\n", "\n").split("\n\n") if p.strip()]
    content = "".join(f"<p>{escape(p.strip()).replace(chr(10), '<br>')}</p>" for p in paragraphs)
    return mail._base_template(content, f"Puoi rispondere a questa email: arriva a {escape(_support(db))}.")


def _support(db: Session) -> str:
    return _setting_value(db, "support_email", "") or "info@girofacile.it"


def _group_members(db: Session, key: str) -> list:
    now = utc_now()
    rules = {
        "trial": lambda u: u.plan_status == "trial" and (not u.trial_ends_at or u.trial_ends_at > now),
        "trial_ended": lambda u: u.plan_status in ("trial", "expired") and u.trial_ends_at and u.trial_ends_at <= now and not u.stripe_subscription_id,
        "active": lambda u: u.plan_status == "active",
        "starter": lambda u: u.plan_status == "active" and u.plan == "starter",
        "business": lambda u: u.plan_status == "active" and u.plan == "business",
        "pro": lambda u: u.plan_status == "active" and u.plan == "pro",
        "all": lambda u: True,
    }
    if key not in rules:
        raise HTTPException(400, "Gruppo non valido")
    return [u for u in _companies(db) if not u.billing_suspended and _addresses(u) and rules[key](u)]


GROUPS = [("trial", "Aziende in prova"), ("trial_ended", "Prova finita senza abbonamento"), ("active", "Aziende con abbonamento"),
          ("starter", "Piano Starter"), ("business", "Piano Business"), ("pro", "Piano Pro"), ("all", "Tutte le aziende")]


@router.get("/compose-options")
def compose_options(user_id: int | None = None, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_emails")
    u = db.get(User, user_id) if user_id else None
    return {"presets": _presets(u, db),
            "groups": [{"key": k, "label": label, "count": len(_group_members(db, k))} for k, label in GROUPS]}


@router.post("/preview")
def preview_manual(payload: dict, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_emails")
    u = db.get(User, payload.get("user_id")) if payload.get("user_id") else None
    return {"subject": (payload.get("subject") or "").strip(), "html": _render_manual(payload.get("body") or "", payload.get("subject") or "", db, u)}


def _send_group(ids: list, subject: str, body: str, actor: str):
    from ..database import SessionLocal
    with SessionLocal() as db:
        for uid in ids:
            u = db.get(User, uid)
            if u and _addresses(u):
                mail._send(u.company_email or u.email, subject, _render_manual(body, subject, db, u), kind="manual", user_id=u.id,
                           sent_by=actor, reply_to=_support(db))


@router.post("/send")
def send_manual(payload: dict, background: BackgroundTasks, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "send_emails")
    subject = " ".join(str(payload.get("subject") or "").split())[:200]
    body = str(payload.get("body") or "")[:20000]
    if not subject or not body.strip():
        raise HTTPException(400, "Scrivi oggetto e testo dell’email")
    actor = superadmin.get("username")
    if payload.get("test"):
        u = db.get(User, payload.get("user_id")) if payload.get("user_id") else None
        to = _admin_address(db, superadmin)
        if not mail._send(to, "[Prova] " + subject, _render_manual(body, subject, db, u), kind="test", sent_by=actor):
            raise HTTPException(502, "Invio non riuscito: controlla le impostazioni SMTP (dettagli in Errori sistema)")
        return {"ok": True, "to": to, "count": 1}
    if payload.get("group"):
        members = _group_members(db, payload["group"])
        if not members:
            raise HTTPException(400, "Nessuna azienda in questo gruppo")
        if len(members) > MAX_GROUP:
            raise HTTPException(400, f"Al massimo {MAX_GROUP} aziende per invio")
        if int(payload.get("confirm_count") or -1) != len(members):
            raise HTTPException(409, "Il numero di destinatari è cambiato: ricarica e conferma di nuovo")
        background.add_task(_send_group, [u.id for u in members], subject, body, actor)
        _activity(db, actor, "email_group_sent", f"Email «{subject}» a {len(members)} aziende (gruppo {payload['group']})")
        db.commit()
        return {"ok": True, "count": len(members), "queued": True}
    u = db.get(User, payload.get("user_id")) if payload.get("user_id") else None
    if not u or is_admin_user(u) or not _addresses(u):
        raise HTTPException(400, "Scegli un utente con un indirizzo email")
    to = u.company_email or u.email
    ok = mail._send(to, subject, _render_manual(body, subject, db, u), kind="manual", user_id=u.id, sent_by=actor, reply_to=_support(db))
    _activity(db, actor, "email_sent", f"Email «{subject}» a {to}")
    db.commit()
    if not ok:
        raise HTTPException(502, "Invio non riuscito: controlla le impostazioni SMTP (dettagli in Errori sistema)")
    return {"ok": True, "to": to, "count": 1}
