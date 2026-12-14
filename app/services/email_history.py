"""Storico email precedente al registro (14/12/2026), ricostruito dai dati che il gestionale conservava già.

Fonti, dalla più certa alla meno certa:
- invii falliti: ogni errore SMTP finiva in Errori sistema con destinatario e oggetto;
- avvisi di prova/abbonamento, ticket risolti, avvisi d'errore e inviti: salvati solo a invio riuscito;
- benvenuto e avviso di nuova registrazione: partono sempre alla registrazione; se quel giorno
  non c'è un errore SMTP per quel destinatario, il server email li ha accettati.
Le righe ricostruite hanno sent_by = RECONSTRUCTED e non hanno il testo dell'email.
"""
import re

from sqlalchemy.orm import Session

from ..core import config
from ..core.dependencies import is_admin_user
from ..models import (BillingNotice, CollaboratorInvitation, EmailLog, SuperAdminCollaborator, SuperAdminProfile,
                      SupportTicket, SystemErrorLog, User)

RECONSTRUCTED = "Storico ricostruito"
NOTICE_SUBJECTS = {"trial-ended": "Prova gratuita terminata", "trial-ending": "La prova gratuita sta per terminare",
                   "payment": "Pagamento da completare", "cancel": "Disdetta registrata"}
SUBJECT_KINDS = (("Benvenuto", "welcome"), ("Nuova registrazione", "new_registration"), ("cliente pagante", "new_paying_customer"),
                 ("Reimposta la password", "password_reset"), ("Errore GiroFacile", "system_error"), ("Ticket GiroFacile", "ticket_resolved"),
                 ("Invito a collaborare", "collaborator_invitation"), ("come autista", "driver_invitation"),
                 ("collaboratore Super Admin", "admin_collaborator_invitation"), ("giro", "route_assigned"))


def _kind_from_subject(subject: str) -> str:
    for needle, kind in SUBJECT_KINDS:
        if needle.lower() in (subject or "").lower():
            return kind
    return "other"


def backfill_email_history(db: Session) -> int:
    """Aggiunge al registro le email passate. Non fa nulla se lo storico è già stato ricostruito."""
    if db.query(EmailLog.id).filter(EmailLog.sent_by == RECONSTRUCTED).first():
        return 0
    rows = []

    def add(when, kind, to, subject, status="sent", user_id=None, error=None):
        if when and to:
            rows.append(EmailLog(created_at=when, kind=kind, to_email=to.strip().lower()[:320], subject=subject[:400],
                                 status=status, user_id=user_id, sent_by=RECONSTRUCTED, error=error))

    # Invii falliti registrati in Errori sistema
    failures = []
    for err in db.query(SystemErrorLog).filter(SystemErrorLog.method == "SMTP").all():
        details = err.technical_details or ""
        to = (re.search(r"Destinatario: (.+)", details) or [None, ""])[1].strip()
        subject = (re.search(r"Oggetto: (.+)", details) or [None, ""])[1].strip()
        if "@" in to:
            failures.append((to.lower(), err.created_at.date()))
            add(err.created_at, _kind_from_subject(subject), to, subject or "—", "failed", error=err.error_message)

    def failed_that_day(to, when):
        return ((to or "").strip().lower(), when.date()) in failures

    profile = db.query(SuperAdminProfile).filter(SuperAdminProfile.username == (config.SUPERADMIN_USERNAME or "admin")).first()
    admin_to = ((profile.email if profile else None) or config.ERROR_NOTIFICATIONS_EMAIL or "").strip()
    users = {u.id: u for u in db.query(User).all()}

    # Registrazioni: benvenuto all'azienda e avviso a te (gli avvisi a te non vanno nello storico del cliente)
    for u in users.values():
        if is_admin_user(u) or not u.created_at:
            continue
        code = f"{u.customer_number:04d}" if u.customer_number is not None else ""
        if u.email and not failed_that_day(u.email, u.created_at):
            add(u.created_at, "welcome", u.email, "🎉 Benvenuto in GiroFacile — La tua prova gratuita è iniziata", user_id=u.id)
        if admin_to and (not profile or profile.notify_new_companies) and not failed_that_day(admin_to, u.created_at):
            add(u.created_at, "new_registration", admin_to, f"🆕 Nuova registrazione GiroFacile — Cliente {code}")

    # Avvisi di prova e abbonamento (salvati solo se l'invio è riuscito)
    for n in db.query(BillingNotice).all():
        u = users.get(n.user_id)
        if not u:
            continue
        if n.notice_key == "superadmin_first_payment":
            add(n.sent_at, "new_paying_customer", admin_to, f"💳 Nuovo cliente pagante GiroFacile — Cliente {u.customer_number or 0:04d}")
        else:
            subject = NOTICE_SUBJECTS.get(n.notice_key.split(":", 1)[0], "Avviso su prova e abbonamento")
            add(n.sent_at, "billing_notice", u.company_email or u.email, subject, user_id=u.id)

    for t in db.query(SupportTicket).filter(SupportTicket.resolved_email_sent.is_(True)).all():
        add(t.updated_at, "ticket_resolved", t.email, f"✅ Ticket GiroFacile #{t.id} risolto", user_id=t.user_id)

    for err in db.query(SystemErrorLog).filter(SystemErrorLog.email_sent.is_(True)).all():
        add(err.created_at, "system_error", config.ERROR_NOTIFICATIONS_EMAIL or admin_to,
            f"🚨 Errore GiroFacile #{err.id} — {(err.severity or 'high').upper()}")

    for inv in db.query(CollaboratorInvitation).filter(CollaboratorInvitation.sent_at.isnot(None)).all():
        add(inv.sent_at, "collaborator_invitation", inv.email, "Invito a collaborare su GiroFacile")

    for c in db.query(SuperAdminCollaborator).filter(SuperAdminCollaborator.invitation_sent.is_(True)).all():
        add(c.invited_at, "admin_collaborator_invitation", c.email, "👥 Sei stato aggiunto come collaboratore Super Admin GiroFacile")

    db.add_all(rows)
    db.commit()
    return len(rows)
