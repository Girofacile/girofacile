"""Superadmin profile, platform settings, activity and collaborators."""


from datetime import datetime
from ..core.clock import utc_now
import json
import os
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from ..core.config import APP_BASE_URL, ERROR_NOTIFICATIONS_EMAIL, GOOGLE_MAPS_API_KEY
from ..core.links import base_url as _links_base_url
from ..core.dependencies import require_superadmin
from ..database import get_db
from ..models import SuperAdminActivityLog, SuperAdminCollaborator
from ..services.email import send_superadmin_collaborator_invitation
from ..core.security import hash_password
from ..services.crm_permissions import guard_grants, guard_account
from .admin_helpers import (
    COLLABORATOR_PERMISSIONS,
    _activity,
    _has_perm,
    _bool_to_str,
    _collaborator_permissions,
    _get_or_create_superadmin_profile,
    _permissions_to_json,
    _profile_to_dict,
    _require_perm,
    guard_delegation,
    _set_setting_value,
    _setting_value,
    _temporary_password,
    collaborator_to_dict,
)


router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/profile")
def admin_profile(db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_platform")
    profile = _get_or_create_superadmin_profile(db, superadmin.get("username"))
    profile.last_access_at = utc_now()
    db.commit()
    db.refresh(profile)
    return _profile_to_dict(profile)


@router.put("/profile")
def admin_update_profile(payload: dict, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_platform")
    profile = _get_or_create_superadmin_profile(db, superadmin.get("username"))
    profile.display_name = (payload.get("display_name") or profile.display_name or "").strip()[:160]
    profile.email = (payload.get("email") or "").strip()[:200]
    profile.phone = (payload.get("phone") or "").strip()[:80]
    initials = (payload.get("avatar_initials") or profile.avatar_initials or "A").strip().upper()[:4]
    profile.avatar_initials = initials or "A"
    profile.notify_errors = bool(payload.get("notify_errors", profile.notify_errors))
    profile.notify_tickets = bool(payload.get("notify_tickets", profile.notify_tickets))
    profile.notify_new_companies = bool(payload.get("notify_new_companies", profile.notify_new_companies))
    profile.notify_new_payments = bool(payload.get("notify_new_payments", profile.notify_new_payments))
    profile.updated_at = utc_now()
    _activity(db, superadmin.get("username"), "superadmin_profile_updated", "Profilo Super Admin aggiornato")
    db.commit()
    db.refresh(profile)
    return _profile_to_dict(profile)


@router.get("/platform-settings")
def admin_platform_settings(db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_platform")
    defaults = {
        "platform_name": "GiroFacile",
        "support_email": "info@girofacile.it",
        "error_notification_email": ERROR_NOTIFICATIONS_EMAIL or "info@girofacile.it",
        "main_domain": APP_BASE_URL or "https://girofacile.it",
        "maintenance_mode": "false",
        "registrations_enabled": "true",
        "trial_days": "14",
        "default_plan": "starter",
        "support_phone": "",
        "ai_enabled": "false",
        "openai_api_key": "",
        "openai_model": "gpt-4o-mini",
        "google_maps_api_key": GOOGLE_MAPS_API_KEY or "",
        "google_geocoding_enabled": "true" if GOOGLE_MAPS_API_KEY else "false",
        "google_routes_enabled": "false",
        "osrm_url": os.getenv("OSRM_URL", "http://localhost:5000"),
        "osrm_cache_version": os.getenv("OSRM_CACHE_VERSION", "v1"),
        "osrm_table_max_coordinates": os.getenv("OSRM_TABLE_MAX_COORDINATES", "100"),
        "osrm_allow_public_fallback": os.getenv("OSRM_ALLOW_PUBLIC_FALLBACK", "false"),
        "traffic_provider": os.getenv("TRAFFIC_PROVIDER", "none"),
        "mapbox_access_token": os.getenv("MAPBOX_ACCESS_TOKEN", ""),
        "mapbox_traffic_cost_eur": os.getenv("MAPBOX_TRAFFIC_COST_EUR", "0"),
        "toll_rates_json": os.getenv("TOLL_RATES_JSON", "{}"),
        "toll_dataset_path": os.getenv("TOLL_DATASET_PATH", ""),
        "stripe_secret_key": os.getenv("STRIPE_SECRET_KEY", ""),
        # Email di invio (SMTP): se non salvate qui valgono quelle del file .env del server.
        "smtp_host": os.getenv("SMTP_HOST", "smtp.ionos.it"),
        "smtp_port": os.getenv("SMTP_PORT", "587"),
        "smtp_user": os.getenv("SMTP_USER", ""),
        "smtp_password": os.getenv("SMTP_PASSWORD", ""),
        "smtp_from": os.getenv("SMTP_FROM", ""),
        "smtp_from_name": os.getenv("SMTP_FROM_NAME", "GiroFacile"),
        "shopify_domain": "",
        "backup_storage_target": "locale",
        "backup_frequency": "manuale",
        "server_console_url": "",
    }
    secret_keys = {"openai_api_key", "google_maps_api_key", "mapbox_access_token", "stripe_secret_key", "smtp_password"}
    environment_only = {"stripe_secret_key", "backup_frequency", "backup_storage_target"}
    return {key: (value if key in environment_only else _setting_value(db, key, value)) for key, value in defaults.items()
            if key not in secret_keys or _has_perm(superadmin, "manage_service_keys")}


@router.put("/platform-settings")
def admin_update_platform_settings(payload: dict, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_platform")
    if payload.get("stripe_secret_key"):
        raise HTTPException(400, "La chiave Stripe si configura nell’ambiente del server; il pannello non la modifica")
    if payload.get("backup_frequency", "manuale") != "manuale" or payload.get("backup_storage_target", "locale") != "locale":
        raise HTTPException(400, "Dal pannello sono disponibili soltanto backup manuali locali; automazione e storage remoto richiedono configurazione di deploy")
    allowed = {
        "platform_name", "support_email", "error_notification_email", "main_domain",
        "maintenance_mode", "registrations_enabled", "trial_days", "default_plan", "support_phone",
        "ai_enabled", "openai_api_key", "openai_model",
        "osrm_url", "osrm_cache_version", "osrm_table_max_coordinates", "osrm_allow_public_fallback",
        "traffic_provider", "mapbox_access_token", "mapbox_traffic_cost_eur", "toll_rates_json", "toll_dataset_path",
        "google_maps_api_key", "google_geocoding_enabled", "google_routes_enabled", "shopify_domain", "backup_storage_target", "backup_frequency", "server_console_url",
        "smtp_host", "smtp_port", "smtp_user", "smtp_password", "smtp_from", "smtp_from_name"
    }
    # Tutta la configurazione email è protetta come le chiavi: cambiare il server
    # farebbe arrivare la password già salvata a una destinazione diversa.
    # Il pannello rimanda sempre i campi email: conta solo un valore davvero cambiato.
    from ..services.email import smtp_config
    # Una chiave o password vuota significa «lasciala com'è»: non si cancella mai di nascosto,
    # nemmeno da chi non ha il permesso sulle chiavi.
    secret_keys = ("smtp_password", "openai_api_key", "google_maps_api_key", "mapbox_access_token", "stripe_secret_key")
    payload = {key: value for key, value in payload.items() if key not in secret_keys or str(value or "").strip()}
    current_smtp = smtp_config()
    # Il pannello rimanda i valori che mostra; possono differire da quelli effettivi (per esempio il
    # mittente vuoto che usa l'utente). Conta come cambio solo un valore diverso da entrambi.
    shown = admin_platform_settings(db, superadmin)
    smtp_changed = bool(payload.get("smtp_password")) or any(
        key in payload and str(payload.get(key) or "").strip() not in (
            str(current_smtp.get(key[5:]) or "").strip(), str(shown.get(key) or "").strip())
        for key in ("smtp_host", "smtp_port", "smtp_user", "smtp_from", "smtp_from_name"))
    if smtp_changed or set(secret_keys[1:]).intersection(payload):
        _require_perm(superadmin, "manage_service_keys")
    if "maintenance_mode" in payload:
        _require_perm(superadmin, "toggle_maintenance")
    for key in allowed:
        if key not in payload:
            continue
        value = payload.get(key)
        if key == "traffic_provider" and value not in ("mapbox", "none"):
            raise HTTPException(400, "Provider traffico non supportato")
        if key == "osrm_cache_version" and (not str(value).strip() or len(str(value)) > 24):
            raise HTTPException(400, "Versione cache OSRM: usa da 1 a 24 caratteri")
        if key in ("mapbox_traffic_cost_eur", "osrm_table_max_coordinates"):
            import math
            try:
                numeric = float(value)
                if not math.isfinite(numeric) or numeric < (2 if key == "osrm_table_max_coordinates" else 0):
                    raise ValueError()
            except (TypeError, ValueError):
                raise HTTPException(400, "Valore numerico non valido")
        if key == "toll_rates_json":
            try:
                rates = json.loads(value)
                if not isinstance(rates, dict) or any(k not in ("A", "B", "3", "4", "5") or float(v) < 0 for k, v in rates.items()):
                    raise ValueError()
            except (TypeError, ValueError):
                raise HTTPException(400, "Tariffe pedaggio: oggetto JSON con classi A, B, 3, 4, 5 e importi non negativi")
        if key in ("maintenance_mode", "registrations_enabled", "ai_enabled", "google_geocoding_enabled", "google_routes_enabled", "osrm_allow_public_fallback"):
            value = _bool_to_str(value)
        if key == "smtp_port":
            try:
                if not 1 <= int(value) <= 65535:
                    raise ValueError()
            except (TypeError, ValueError):
                raise HTTPException(400, "Porta SMTP non valida (di solito 587)")
        if key in ("smtp_user", "smtp_from") and value and "@" not in str(value):
            raise HTTPException(400, "Utente e mittente email devono essere indirizzi email")
        if key == "trial_days":
            try:
                value = str(max(0, min(int(value), 365)))
            except Exception:
                value = "14"
        _set_setting_value(db, key, str(value or "").strip())
    _activity(db, superadmin.get("username"), "platform_settings_updated", "Impostazioni SaaS aggiornate")
    db.commit()
    return admin_platform_settings(db, superadmin)


@router.post("/platform-settings/test-email")
def admin_test_email(payload: dict, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    """Invia un'email di prova con le impostazioni salvate, per controllare che l'invio funzioni."""
    _require_perm(superadmin, "manage_platform")
    _require_perm(superadmin, "manage_service_keys")
    from ..services.email import _send, smtp_config
    to_email = str(payload.get("to") or "").strip() or _setting_value(db, "error_notification_email", "") or smtp_config()["from"]
    if "@" not in to_email:
        raise HTTPException(400, "Indica l'indirizzo a cui mandare l'email di prova")
    ok = _send(to_email, "GiroFacile · email di prova", "<p>Questa è un'email di prova inviata dal pannello Super Admin di GiroFacile.</p><p>Se la leggi, l'invio delle email funziona.</p>", kind="test", sent_by=superadmin.get("username"))
    if not ok:
        raise HTTPException(502, "Invio non riuscito: controlla server, porta, utente e password (dettagli in Errori sistema)")
    _activity(db, superadmin.get("username"), "platform_test_email", f"Email di prova inviata a {to_email}")
    db.commit()
    return {"ok": True, "to": to_email}


@router.get("/activity")
def admin_activity(limit: int = 80, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "view_activity")
    limit = max(1, min(limit, 200))
    rows = db.query(SuperAdminActivityLog).order_by(SuperAdminActivityLog.created_at.desc()).limit(limit).all()
    return [{
        "id": r.id,
        "actor_username": r.actor_username or "",
        "action": r.action,
        "description": r.description or "",
        "severity": r.severity,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    } for r in rows]


@router.get("/collaborator-permissions")
def admin_collaborator_permissions(superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_collaborators")
    return COLLABORATOR_PERMISSIONS


@router.get("/collaborators")
def admin_collaborators(db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_collaborators")
    rows = db.query(SuperAdminCollaborator).order_by(SuperAdminCollaborator.created_at.desc()).all()
    return [collaborator_to_dict(c) for c in rows]


@router.post("/collaborators")
def admin_create_collaborator(payload: dict, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_collaborators")
    full_name = (payload.get("full_name") or "").strip()
    email = (payload.get("email") or "").strip().lower()
    if len(full_name) < 2:
        raise HTTPException(400, "Inserisci il nome del collaboratore")
    if "@" not in email:
        raise HTTPException(400, "Inserisci una email valida")
    exists = db.query(SuperAdminCollaborator).filter(SuperAdminCollaborator.email == email).first()
    if exists:
        raise HTTPException(400, "Esiste già un collaboratore con questa email")
    temporary = _temporary_password()
    guard_grants(superadmin, payload.get("permissions") or {})
    guard_delegation(superadmin, None, payload.get("permissions") or {})
    permissions_json = _permissions_to_json(payload)
    collab = SuperAdminCollaborator(
        full_name=full_name,
        email=email,
        phone=(payload.get("phone") or "").strip(),
        role_label=(payload.get("role_label") or "Collaboratore").strip(),
        password_hash=hash_password(temporary),
        permissions_json=permissions_json,
        is_active=bool(payload.get("is_active", True)),
        invited_at=utc_now(),
    )
    db.add(collab)
    db.commit()
    db.refresh(collab)
    perms = _collaborator_permissions(collab)
    labels = [label for key, label in COLLABORATOR_PERMISSIONS.items() if perms.get(key)]
    sent = send_superadmin_collaborator_invitation(
        email, full_name, temporary, ", ".join(labels[:4]) + ("..." if len(labels) > 4 else "") or "Nessun permesso operativo",
        f"{_links_base_url(APP_BASE_URL, "admin").rstrip('/')}/admin/login"
    )
    if not sent and superadmin.get("role") != "superadmin":
        # La password temporanea non si mostra mai a un delegato: senza email l'account non si crea.
        db.delete(collab)
        db.commit()
        raise HTTPException(502, "Email di invito non inviata: riprova più tardi o chiedi al titolare")
    collab.invitation_sent = bool(sent)
    _activity(db, superadmin.get("username"), "collaborator_created", f"Creato collaboratore {full_name} ({email})")
    db.commit()
    db.refresh(collab)
    result = collaborator_to_dict(collab)
    result["temporary_password"] = temporary if not sent else ""
    result["email_sent"] = bool(sent)
    return result


@router.put("/collaborators/{collaborator_id}")
def admin_update_collaborator(collaborator_id: int, payload: dict, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_collaborators")
    collab = db.get(SuperAdminCollaborator, collaborator_id)
    if not collab:
        raise HTTPException(404, "Collaboratore non trovato")
    guard_account(superadmin, collab)
    guard_delegation(superadmin, collab, payload.get("permissions") or {})
    guard_grants(superadmin, payload.get("permissions") or {}, _collaborator_permissions(collab))
    collab.full_name = (payload.get("full_name") or collab.full_name).strip()[:180]
    collab.phone = (payload.get("phone") or "").strip()[:80]
    collab.role_label = (payload.get("role_label") or "Collaboratore").strip()[:120]
    collab.permissions_json = _permissions_to_json(payload)
    collab.is_active = bool(payload.get("is_active", collab.is_active))
    collab.updated_at = utc_now()
    _activity(db, superadmin.get("username"), "collaborator_updated", f"Aggiornato collaboratore {collab.full_name}")
    db.commit()
    db.refresh(collab)
    return collaborator_to_dict(collab)


@router.post("/collaborators/{collaborator_id}/resend")
def admin_resend_collaborator(collaborator_id: int, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_collaborators")
    collab = db.query(SuperAdminCollaborator).filter_by(id=collaborator_id).with_for_update().populate_existing().first()
    if not collab:
        raise HTTPException(404, "Collaboratore non trovato")
    guard_account(superadmin, collab)
    guard_delegation(superadmin, collab)
    temporary = _temporary_password()
    collab.password_hash = hash_password(temporary)
    collab.invited_at = utc_now()
    perms = _collaborator_permissions(collab)
    labels = [label for key, label in COLLABORATOR_PERMISSIONS.items() if perms.get(key)]
    sent = send_superadmin_collaborator_invitation(
        collab.email, collab.full_name, temporary, ", ".join(labels[:4]) + ("..." if len(labels) > 4 else "") or "Nessun permesso operativo",
        f"{_links_base_url(APP_BASE_URL, "admin").rstrip('/')}/admin/login"
    )
    if not sent and superadmin.get("role") != "superadmin":
        # Senza email la password resta quella di prima e non viene mai mostrata al delegato.
        db.rollback()
        raise HTTPException(502, "Email di invito non inviata: la password non è stata cambiata. Riprova o chiedi al titolare")
    collab.invitation_sent = bool(sent)
    collab.updated_at = utc_now()
    _activity(db, superadmin.get("username"), "collaborator_invitation_resent", f"Reinvitato collaboratore {collab.full_name}")
    db.commit()
    result = collaborator_to_dict(collab)
    result["temporary_password"] = temporary if not sent else ""
    result["email_sent"] = bool(sent)
    return result


@router.delete("/collaborators/{collaborator_id}")
def admin_delete_collaborator(collaborator_id: int, db: Session = Depends(get_db), superadmin: dict = Depends(require_superadmin)):
    _require_perm(superadmin, "manage_collaborators")
    collab = db.get(SuperAdminCollaborator, collaborator_id)
    if not collab:
        raise HTTPException(404, "Collaboratore non trovato")
    guard_account(superadmin, collab)
    guard_delegation(superadmin, collab)
    from ..crm_models import CRMCompany
    if db.query(CRMCompany).filter(CRMCompany.owner_id == collaborator_id).first():
        raise HTTPException(409, "Riassegna le aziende CRM prima di eliminare il commerciale")
    _activity(db, superadmin.get("username"), "collaborator_deleted", f"Eliminato collaboratore {collab.full_name}", "warning")
    db.delete(collab)
    db.commit()
    return {"ok": True}
