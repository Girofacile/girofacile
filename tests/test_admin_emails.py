"""Super Admin › Email: registro di ogni invio, automatiche spegnibili, storico per utente e invio manuale."""
import pytest
from sqlalchemy.orm import sessionmaker

from test_agents_feature import env  # noqa: F401

ADMIN = {"username": "owner", "role": "superadmin", "permissions": {"all": True}}


@pytest.fixture
def panel(env, monkeypatch):  # noqa: F811
    from app import database
    from app.core.dependencies import require_superadmin
    from app.routers.admin_emails import router
    from app.services import email
    client, db, owner, other, *_ = env
    client.app.include_router(router)
    client.app.dependency_overrides[require_superadmin] = lambda: ADMIN
    # Il registro scrive con una sessione propria: la si lega al database del test.
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=db.get_bind()))
    delivered = []
    monkeypatch.setattr(email, "_deliver", lambda to, subject, html, reply_to=None: delivered.append((to, subject, html)) or (True, None))
    owner.company_name, owner.company_email, owner.customer_number = "Trasporti Esposito S.r.l.", "info@esposito.test", 142
    other.company_name, other.email, other.plan_status = "Rapida Cargo", "info@rapida.test", "trial"
    db.commit()
    return client, db, owner, other, delivered


def test_every_email_is_logged_and_disabled_ones_do_not_leave(panel):
    from app.models import EmailLog
    from app.services import email
    client, db, owner, other, delivered = panel
    assert email.send_welcome("info@esposito.test", "owner", "Trasporti Esposito S.r.l.", 14)
    assert client.put("/api/admin/emails/automatic/welcome", json={"enabled": False}).json()["enabled"] is False
    assert email.send_welcome("info@esposito.test", "owner", "Trasporti Esposito S.r.l.", 14)  # spenta: nessun invio
    assert len(delivered) == 1
    rows = db.query(EmailLog).order_by(EmailLog.id).all()
    assert [(r.kind, r.status) for r in rows] == [("welcome", "sent"), ("welcome", "skipped")]
    assert rows[0].html_body  # il benvenuto si può riaprire e reinviare
    overview = client.get("/api/admin/emails/overview").json()
    welcome = next(a for a in overview["automatic"] if a["kind"] == "welcome")
    assert welcome["enabled"] is False and welcome["sent_30d"] == 1 and overview["stats"]["sent"] == 1


def test_security_and_invitation_emails_cannot_be_turned_off_and_keep_no_body(panel):
    from app.models import EmailLog
    from app.services import email
    client, db, *_ = panel
    assert client.put("/api/admin/emails/automatic/password_reset", json={"enabled": False}).status_code == 400
    email.send_password_reset("info@esposito.test", "Luca", "https://girofacile.it/reset?token=segreto")
    row = db.query(EmailLog).one()
    assert row.kind == "password_reset" and row.status == "sent" and row.html_body is None
    assert client.post(f"/api/admin/emails/log/{row.id}/resend").status_code == 400


def test_preview_does_not_send_or_log(panel):
    from app.models import EmailLog
    client, db, owner, other, delivered = panel
    for kind in ("welcome", "route_assigned", "password_reset", "billing_notice", "system_error"):
        data = client.get(f"/api/admin/emails/automatic/{kind}/preview").json()
        assert data["subject"] and "GiroFacile" in data["html"]
    assert delivered == [] and db.query(EmailLog).count() == 0


def test_user_history_and_manual_email(panel):
    client, db, owner, other, delivered = panel
    from app.services import email
    email.send_ticket_resolved("info@esposito.test", {"id": 3, "oggetto": "Import"})
    found = client.get("/api/admin/emails/users", params={"q": "espos"}).json()
    assert [u["id"] for u in found] == [owner.id] and found[0]["customer_code"] == "0142"
    presets = client.get("/api/admin/emails/compose-options", params={"user_id": owner.id}).json()["presets"]
    welcome = next(p for p in presets if p["key"] == "welcome")
    assert "Trasporti Esposito S.r.l." in welcome["body"]
    sent = client.post("/api/admin/emails/send", json={"user_id": owner.id, "subject": "Ciao {azienda}",
                                                       "body": "Ciao {azienda},\n<b>prova</b>\n\nSecondo paragrafo"})
    assert sent.status_code == 200, sent.text
    to, subject, html = delivered[-1]
    assert to == "info@esposito.test" and "&lt;b&gt;prova&lt;/b&gt;" in html and "Ciao Trasporti Esposito S.r.l.," in html
    history = client.get(f"/api/admin/emails/users/{owner.id}").json()
    assert [h["kind"] for h in history["history"]] == ["manual", "ticket_resolved"]
    assert history["history"][0]["sent_by"] == "owner"


def test_group_email_needs_matching_confirmation(panel):
    client, db, owner, other, delivered = panel
    groups = {g["key"]: g["count"] for g in client.get("/api/admin/emails/compose-options").json()["groups"]}
    assert groups["trial"] == 1
    payload = {"group": "trial", "subject": "Novità", "body": "Testo"}
    assert client.post("/api/admin/emails/send", json={**payload, "confirm_count": 5}).status_code == 409
    assert client.post("/api/admin/emails/send", json={**payload, "confirm_count": 1}).json()["count"] == 1
    assert [d[0] for d in delivered] == ["info@rapida.test"]


def test_failed_email_is_logged_and_resent(panel, monkeypatch):
    from app.models import EmailLog
    from app.services import email
    client, db, owner, other, delivered = panel
    monkeypatch.setattr(email, "_deliver", lambda *a: (False, "SMTP non raggiungibile"))
    assert email.send_welcome("info@esposito.test", "owner", "Esposito", 14) is False
    row = db.query(EmailLog).one()
    assert row.status == "failed" and "SMTP" in row.error
    assert client.get("/api/admin/emails/log", params={"status": "failed"}).json()["total"] == 1
    monkeypatch.setattr(email, "_deliver", lambda to, subject, html, reply_to=None: delivered.append(to) or (True, None))
    assert client.post(f"/api/admin/emails/log/{row.id}/resend").json() == {"ok": True}
    assert delivered == ["info@esposito.test"]


def test_collaborator_without_email_permission_is_refused(panel):
    from app.core.dependencies import require_superadmin
    client, *_ = panel
    client.app.dependency_overrides[require_superadmin] = lambda: {"username": "c", "role": "collaborator", "permissions": {"view_emails": True}}
    assert client.get("/api/admin/emails/overview").status_code == 200
    assert client.post("/api/admin/emails/send", json={"user_id": 1, "subject": "a", "body": "b"}).status_code == 403
    assert client.put("/api/admin/emails/automatic/welcome", json={"enabled": False}).status_code == 403


def test_manual_email_replies_go_to_support(panel, monkeypatch):
    from app.services import email
    client, db, owner, other, delivered = panel
    seen = []
    monkeypatch.setattr(email, "_deliver", lambda to, subject, html, reply_to=None: seen.append(reply_to) or (True, None))
    client.post("/api/admin/emails/send", json={"user_id": owner.id, "subject": "Ciao", "body": "Testo"})
    assert seen == ["info@girofacile.it"]


def test_history_rebuilt_from_existing_data(panel):
    from datetime import datetime
    from app.models import BillingNotice, EmailLog, SupportTicket, SystemErrorLog
    from app.services.email_history import RECONSTRUCTED, backfill_email_history
    client, db, owner, other, delivered = panel
    owner.created_at = datetime(2026, 12, 7, 13, 35)
    owner.email, other.email = "andrea@example.com", "altro@example.com"
    db.add(BillingNotice(user_id=owner.id, notice_key="cancel:2026-12-18", sent_at=datetime(2026, 11, 19, 8)))
    db.add(SupportTicket(user_id=owner.id, email=owner.email, tipo="altro", oggetto="x", messaggio="y", status="chiuso",
                         resolved_email_sent=True, updated_at=datetime(2026, 11, 20)))
    db.add(SystemErrorLog(method="SMTP", error_type="SMTPConfigurationError", error_message="Credenziali non valide",
                          technical_details=f"Destinatario: {other.email}\nOggetto: 🎉 Benvenuto in GiroFacile\n",
                          severity="critical", status="new", created_at=other.created_at))
    db.commit()
    added = backfill_email_history(db)
    assert added and backfill_email_history(db) == 0
    rows = db.query(EmailLog).filter(EmailLog.sent_by == RECONSTRUCTED).all()
    mine = {(r.kind, r.status) for r in rows if r.user_id == owner.id}
    assert {("welcome", "sent"), ("billing_notice", "sent"), ("ticket_resolved", "sent")} <= mine
    # Il benvenuto fallito non diventa «inviato»: resta solo l'errore registrato
    theirs = [(r.kind, r.status) for r in rows if r.to_email == other.email.lower()]
    assert ("welcome", "failed") in theirs and ("welcome", "sent") not in theirs
    history = client.get(f"/api/admin/emails/users/{owner.id}").json()["history"]
    assert any(h["reconstructed"] and h["kind"] == "welcome" for h in history)
