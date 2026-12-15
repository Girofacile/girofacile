from ..services.identity import ensure_login_email_available
from ..core.brand import normalize_brand_color
from ..services.unload_time import LIMITS as UNLOAD_LIMITS, settings as unload_settings
from ..services.platform_policy import require_registration, trial_days, default_plan
from ..services.sessions import read_session, active_identity, logout_sessions, read_superadmin_session, credential
from ..core.security import make_account_token
from datetime import datetime, timedelta
from ..core.clock import utc_now
import base64
import hashlib
import io
import secrets

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session

from ..core.config import APP_BASE_URL, APP_USER, SUPERADMIN_USERNAME, SUPERADMIN_PASSWORD, TRIAL_DAYS, ERROR_NOTIFICATIONS_EMAIL
from ..core.links import base_url as _links_base_url
from ..core.http_security import cookie_options, COOKIE_DOMAIN
from ..core.dependencies import current_user, is_admin_user
from ..core.security import hash_password, make_token, make_superadmin_token, make_superadmin_collaborator_token, password_needs_rehash, validate_password_strength, verify_password, verify_token
from ..database import get_db
from ..models import CompanyCollaborator, Agent, AgentAccount, Customer, Deposit, Driver, DriverAccount, PasswordResetToken, RoutePlan, User, Vehicle, SuperAdminCollaborator, SuperAdminProfile
from ..schemas import SignupIn
from ..services.plans import user_plan_info, get_plan_limits, require_feature
from ..services.plan_features import delivery_preferences, feature_enabled
from ..services.agents_feature import require_agents_enabled
from ..services.sector_config import get_sector_config, normalize_sector_key, public_sector_options

router = APIRouter()


def _workspace_operational_for_user(user: User) -> bool:
    """v50: i settori già verticalizzati hanno dashboard operativa attiva.

    Distribuzione/Cash & Carry mantiene la dashboard storica completa.
    Logistica/Corrieri locali viene attivata con la nuova interfaccia v50.
    Gli altri settori restano nella dashboard pulita finché non vengono cuciti su misura.
    """
    # v89: un unico prodotto per tutte le aziende che effettuano consegne.
    return True



@router.get("/api/signup/address-suggestions")
def signup_address_suggestions(request: Request, q: str = "", session: str = "", db: Session = Depends(get_db)):
    """Sede operativa nella registrazione: suggerimenti Google Places mentre si scrive."""
    from ..core.http_security import _client_ip
    from ..services import signup_address
    require_registration(db)
    if len((q or "").strip()) < 4:
        return []
    signup_address.limit_visitor(_client_ip(request))
    return signup_address.suggestions(db, q, session)


@router.get("/api/signup/address-details")
def signup_address_details(request: Request, place_id: str = "", session: str = "", db: Session = Depends(get_db)):
    """Indirizzo scelto tra i suggerimenti: via, città, CAP e paese per la sede operativa."""
    from ..core.http_security import _client_ip
    from ..services import signup_address
    require_registration(db)
    signup_address.limit_visitor(_client_ip(request))
    return signup_address.details(db, place_id, session)


@router.post("/api/signup")
def signup(data: SignupIn, response: Response, db: Session = Depends(get_db), background: BackgroundTasks = None, request: Request = None):
    # Email dopo la risposta (un server email lento non rallenta la registrazione); senza coda, subito.
    later = background.add_task if background is not None else (lambda fn, *a, **k: fn(*a, **k))
    require_registration(db)
    username = (data.username or "").strip()
    password = data.password or ""
    email = (data.email or "").strip().lower() or None
    if len(username) < 3:
        raise HTTPException(400, "Inserisci un nome utente di almeno 3 caratteri")
    if not email or "@" not in email:
        raise HTTPException(400, "Inserisci un'email valida per l'account")
    # Sede operativa obbligatoria: un indirizzo completo in una riga (scelto dai suggerimenti Google).
    # Città, CAP e paese arrivano dall'indirizzo scelto; i dati fiscali si completano poi dalla pagina Azienda.
    if len((data.company_address or "").strip()) < 5:
        raise HTTPException(400, "Inserisci la sede operativa")
    try:
        validate_password_strength(password, context_values=(username, email, data.company_name))
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if username.lower() == (APP_USER or "admin").strip().lower() or db.query(User).filter(func.lower(User.username) == username.lower()).first():
        raise HTTPException(400, "Nome utente già registrato")
    if email and db.query(User).filter(User.email == email).first():
        raise HTTPException(400, "Email già registrata")
    from ..services.fiscal import validate_fiscal
    validate_fiscal({"company_vat": data.company_vat, "company_fiscal_code": data.company_fiscal_code,
                     "company_pec": data.company_pec, "company_sdi": data.company_sdi})
    ensure_login_email_available(db, email, "user")
    configured_trial_days = trial_days(db)
    trial_ends = utc_now() + timedelta(days=configured_trial_days)
    selected_plan = (getattr(data, "plan", None) or default_plan(db)).strip().lower()
    if selected_plan not in {"starter", "business", "pro"}:
        selected_plan = "starter"
    selected_limits = get_plan_limits(selected_plan)
    # Numero cliente commerciale progressivo, separato dall'ID tecnico.
    # PostgreSQL è il DB ufficiale: il lock serializza le registrazioni concorrenti.
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        db.execute(text("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE"))
    next_customer_number = (db.query(func.max(User.customer_number)).scalar() or 0) + 1

    user = User(
        username=username,
        customer_number=next_customer_number,
        email=email,
        company_name=(data.company_name or "").strip() or None,
        company_phone=(data.company_phone or "").strip() or None,
        company_vat=(data.company_vat or "").strip() or None,
        company_fiscal_code=(data.company_fiscal_code or "").strip() or None,
        company_pec=(data.company_pec or "").strip() or None,
        company_sdi=(data.company_sdi or "").strip() or None,
        company_address=(data.company_address or "").strip() or None,
        company_city=(data.company_city or "").strip() or None,
        company_zip=(data.company_zip or "").strip() or None,
        company_country=(data.company_country or "Italia").strip() or "Italia",
        company_legal_address=(data.company_legal_address or "").strip() or None,
        company_billing_address=(data.company_billing_address or "").strip() or None,
        company_sector="distribution",  # v89: valore legacy interno; nessuna verticalizzazione UI
        company_activity_type=(data.company_activity_type or "").strip() or None,
        company_size=(data.company_size or "").strip() or None,
        daily_deliveries=(data.daily_deliveries or "").strip() or None,
        has_time_windows=bool(data.has_time_windows),
        needs_signature=bool(data.needs_signature and selected_limits.get('has_delivery_signature')),
        needs_photo_proof=bool(data.needs_photo_proof and selected_limits.get('has_photo_proof')),
        has_refrigerated_goods=bool(data.has_refrigerated_goods),
        has_ztl=bool(data.has_ztl),
        needs_tail_lift=bool(data.needs_tail_lift),
        universal_features_initialized=True,
        delivery_signature_enabled=bool(data.needs_signature and selected_limits.get('has_delivery_signature')),
        password_hash=hash_password(password),
        plan=selected_plan,
        plan_status="trial",
        trial_ends_at=trial_ends,
        # Casella facoltativa del modulo: data del consenso a comunicare a Meta l'avvenuta iscrizione.
        meta_signup_consent_at=utc_now() if data.meta_signup_consent else None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    response.set_cookie(
        "session", make_token(user.id, user.password_hash),
        **cookie_options(60 * 60 * 24 * 7),
    )
    # Email di benvenuto al cliente. _send registra già gli eventuali errori SMTP.
    if email:
        from ..services.email import send_welcome
        # Dopo la risposta: un server email lento non rallenta la registrazione.
        later(send_welcome,
            to_email=email,
            username=username,
            company_name=data.company_name or username,
            trial_days=configured_trial_days,
        )

    # Iscrizione comunicata a Meta dal server, solo con la casella spuntata (dopo la risposta).
    if data.meta_signup_consent and email:
        from ..core.http_security import _client_ip
        from ..services.meta_conversions import send_signup
        later(send_signup,
            email=email,
            user_id=user.id,
            event_id=data.meta_event_id,
            ip=_client_ip(request) if request is not None else None,
            user_agent=request.headers.get("user-agent") if request is not None else None,
            fbc=data.meta_fbc,
            fbp=data.meta_fbp,
            base_url=_links_base_url() or "https://girofacile.it",
        )

    # Notifica al Super Admin: rispetta il toggle "Nuove aziende".
    profile = db.query(SuperAdminProfile).filter(SuperAdminProfile.username == (SUPERADMIN_USERNAME or "admin")).first()
    notify_new_companies = bool(profile.notify_new_companies) if profile else True
    admin_email = ((profile.email if profile else None) or ERROR_NOTIFICATIONS_EMAIL or "").strip()
    if notify_new_companies and admin_email:
        from ..services.email import send_new_company_registration
        later(send_new_company_registration,
            to_email=admin_email,
            customer_code=f"{user.customer_number:04d}",
            company_name=user.company_name or user.username,
            account_email=user.email or "",
            username=user.username,
            plan=user.plan or "starter",
        )

    return {
        "ok": True,
        "customer_code": f"{user.customer_number:04d}",
        "username": user.username,
        "company_name": user.company_name,
        "is_admin": is_admin_user(user),
        **user_plan_info(user),
    }




# -----------------------------------------------------------------------
# Login separato Super Admin SaaS
# -----------------------------------------------------------------------
def _is_superadmin_credentials(identifier: str, password: str) -> bool:
    return (identifier or "").strip().lower() == (SUPERADMIN_USERNAME or "admin").strip().lower() and hmac_compare(password or "", SUPERADMIN_PASSWORD or "")


def hmac_compare(a: str, b: str) -> bool:
    # confronto costante semplice senza esporre il valore delle credenziali
    import hmac
    return hmac.compare_digest((a or "").encode(), (b or "").encode())


@router.post("/api/admin/login")
def superadmin_login(payload: dict, response: Response, db: Session = Depends(get_db)):
    identifier = (payload.get("username") or payload.get("email") or "").strip()
    identifier_norm = identifier.lower()
    password = payload.get("password") or ""
    if _is_superadmin_credentials(identifier, password):
        response.delete_cookie("session", path="/", domain=COOKIE_DOMAIN)
        response.delete_cookie("driver_session", path="/", domain=COOKIE_DOMAIN)
        response.delete_cookie("agent_session", path="/", domain=COOKIE_DOMAIN)
        response.set_cookie("superadmin_session", make_superadmin_token(SUPERADMIN_USERNAME, SUPERADMIN_PASSWORD), **cookie_options(60 * 60 * 24 * 7))
        return {"ok": True, "role": "superadmin", "redirect_url": "/admin"}

    collaborator = db.query(SuperAdminCollaborator).filter(func.lower(SuperAdminCollaborator.email) == identifier_norm).first()
    if collaborator and collaborator.is_active and verify_password(password, collaborator.password_hash):
        authenticated_hash = collaborator.password_hash
        collaborator.last_access_at = utc_now()
        db.commit()
        response.delete_cookie("session", path="/", domain=COOKIE_DOMAIN)
        response.delete_cookie("driver_session", path="/", domain=COOKIE_DOMAIN)
        response.delete_cookie("agent_session", path="/", domain=COOKIE_DOMAIN)
        response.set_cookie("superadmin_session", make_superadmin_collaborator_token(collaborator.id, authenticated_hash), **cookie_options(60 * 60 * 24 * 7))
        return {"ok": True, "role": "collaborator", "redirect_url": "/admin"}

    raise HTTPException(401, "Credenziali Super Admin non corrette")


@router.post("/api/admin/logout")
def superadmin_logout(response: Response, request: Request, db: Session = Depends(get_db)):
    logout_sessions(request, response, db, ('superadmin_session',))
    return {'ok': True}


@router.get("/api/admin/me")
def superadmin_me(request: Request, db: Session = Depends(get_db)):
    username = read_superadmin_session(request.cookies.get("superadmin_session"), db)
    if not username:
        return {"authenticated": False, "role": None}
    if str(username).startswith("collab:"):
        try:
            collaborator_id = int(str(username).split(":", 1)[1])
        except Exception:
            return {"authenticated": False, "role": None}
        collaborator = db.get(SuperAdminCollaborator, collaborator_id)
        if not collaborator or not collaborator.is_active:
            return {"authenticated": False, "role": None}
        import json
        try:
            permissions = json.loads(collaborator.permissions_json or "{}")
        except Exception:
            permissions = {}
        return {
            "authenticated": True,
            "role": "collaborator",
            "username": collaborator.email,
            "display_name": collaborator.full_name,
            "permissions": permissions,
            "redirect_url": "/admin",
        }
    if username.strip().lower() != (SUPERADMIN_USERNAME or "admin").strip().lower():
        return {"authenticated": False, "role": None}
    return {"authenticated": True, "role": "superadmin", "username": username, "display_name": username, "permissions": {"all": True}, "redirect_url": "/admin"}

@router.post("/api/login")
# Sincrona di proposito: password e database girano fuori dal ciclo che serve le altre richieste.
def login(payload: dict, response: Response, db: Session = Depends(get_db)):
    """Login unico multi-ruolo.

    L'utente inserisce email/username e password da /login. Il backend
    riconosce automaticamente il ruolo e restituisce la destinazione corretta:
    admin/azienda -> /dashboard, autista -> /driver, agente -> /agent.
    """
    identifier = (payload.get("username") or payload.get("email") or "").strip()
    identifier_norm = identifier.lower()
    password = payload.get("password") or ""

    # Super Admin SaaS: anche se viene inserito per errore nel login unico,
    # non viene mai trattato come profilo aziendale.
    if _is_superadmin_credentials(identifier, password):
        response.delete_cookie("session", path="/", domain=COOKIE_DOMAIN)
        response.delete_cookie("driver_session", path="/", domain=COOKIE_DOMAIN)
        response.delete_cookie("agent_session", path="/", domain=COOKIE_DOMAIN)
        response.set_cookie("superadmin_session", make_superadmin_token(SUPERADMIN_USERNAME, SUPERADMIN_PASSWORD), **cookie_options(60 * 60 * 24 * 7))
        return {"ok": True, "role": "superadmin", "redirect_url": "/admin"}

    # 1) Account azienda / amministratore
    user = db.query(User).filter(
        or_(
            func.lower(User.username) == identifier_norm,
            func.lower(User.email) == identifier_norm,
        )
    ).first()
    if user and verify_password(password, user.password_hash):
        _set_login_cookie_for_role(response, "admin", user)
        return {
            "ok": True,
            "role": "admin",
            "redirect_url": _redirect_for_role("admin"),
            "username": user.username,
            "email": user.email,
            "company_name": user.company_name,
            "company_logo_url": company_logo_src(user),
            "company_email": user.company_email,
            "company_phone": user.company_phone,
            "company_vat": user.company_vat,
            "company_address": user.company_address,
            "company_city": user.company_city,
            "company_zip": user.company_zip,
            "company_country": user.company_country,
            "company_sector": getattr(user, "company_sector", None) or "",
            "company_activity_type": getattr(user, "company_activity_type", None) or "",
            "sector_config": get_sector_config(getattr(user, "company_sector", None)),
            "sector_options": public_sector_options(),
            "onboarding_completed": user.onboarding_completed,
            "onboarding_dismissed": user.onboarding_dismissed,
            "workspace_operational": _workspace_operational_for_user(user),
            "is_admin": is_admin_user(user),
            **user_plan_info(user),
        }

    # Company collaborator credentials never become owner credentials.
    collaborator = db.query(CompanyCollaborator).filter(func.lower(CompanyCollaborator.email) == identifier_norm).first()
    if collaborator and verify_password(password, collaborator.password_hash):
        if not active_identity(collaborator, db):
            raise HTTPException(403, "Account collaboratore disabilitato")
        collaborator.last_login = utc_now()
        if password_needs_rehash(collaborator.password_hash):
            collaborator.password_hash = hash_password(password)
        db.commit()
        _set_login_cookie_for_role(response, "collaborator", collaborator)
        from .collaborators import collaborator_session
        return collaborator_session(collaborator, db.get(User, collaborator.user_id))

    # 2) Account autista
    driver_account = db.query(DriverAccount).filter(func.lower(DriverAccount.email) == identifier_norm).first()
    if driver_account and verify_password(password, driver_account.password_hash):
        if not active_identity(driver_account, db):
            raise HTTPException(403, "Account autista disabilitato")
        if password_needs_rehash(driver_account.password_hash):
            driver_account.password_hash = hash_password(password)
        driver_account.last_login = utc_now()
        db.commit()
        _set_login_cookie_for_role(response, "driver", driver_account)
        driver = db.get(Driver, driver_account.driver_id)
        driver_name = f"{driver.nome} {driver.cognome or ''}".strip() if driver else driver_account.email
        return {
            "ok": True,
            "role": "driver",
            "redirect_url": _redirect_for_role("driver"),
            "email": driver_account.email,
            "driver_name": driver_name,
        }

    # 3) Account agente
    agent_account = db.query(AgentAccount).filter(func.lower(AgentAccount.email) == identifier_norm).first()
    if agent_account and verify_password(password, agent_account.password_hash):
        agent = db.get(Agent, agent_account.agent_id)
        require_agents_enabled(db.get(User, agent.user_id) if agent else None)
        if not active_identity(agent_account, db):
            raise HTTPException(403, "Account agente disabilitato")
        if password_needs_rehash(agent_account.password_hash):
            agent_account.password_hash = hash_password(password)
        agent_account.last_login = utc_now()
        db.commit()
        _set_login_cookie_for_role(response, "agent", agent_account)
        agent = db.get(Agent, agent_account.agent_id)
        agent_name = f"{agent.nome} {agent.cognome or ''}".strip() if agent else agent_account.email
        return {
            "ok": True,
            "role": "agent",
            "redirect_url": _redirect_for_role("agent"),
            "email": agent_account.email,
            "agent_name": agent_name,
        }

    raise HTTPException(401, "Email o password non corretti")


@router.post("/api/logout")
def logout(response: Response, request: Request, db: Session = Depends(get_db)):
    logout_sessions(request, response, db)
    return {'ok': True}


def _read_driver_session(raw, db):
    return read_session(raw, 'driver', db)


def _read_agent_session(raw, db):
    return read_session(raw, 'agent', db)


@router.get("/api/me")
def me(request: Request, db: Session = Depends(get_db)):
    result = _me(request, db)
    # Se l'AI è spenta per tutta la piattaforma, i pulsanti AI non si mostrano: l'azienda non deve
    # vedere avvisi che riguardano la configurazione del servizio.
    limits = result.get("limits") if isinstance(result, dict) else None
    if isinstance(limits, dict) and limits.get("has_ai"):
        from ..services.platform_settings import ai_enabled
        if not ai_enabled(db):
            result["limits"] = {**limits, "has_ai": False}
    return result


def _me(request: Request, db: Session):
    user = read_session(request.cookies.get("session"), "user", db)
    if user:
        return {
            "authenticated": True,
            "role": "admin",
            "redirect_url": _redirect_for_role("admin"),
            "username": user.username,
            "email": user.email,
            "company_name": user.company_name,
            "company_logo_url": company_logo_src(user),
            "company_email": user.company_email,
            "company_phone": user.company_phone,
            "company_vat": user.company_vat,
            "company_address": user.company_address,
            "company_city": user.company_city,
            "company_zip": user.company_zip,
            "company_country": user.company_country,
            "company_sector": getattr(user, "company_sector", None) or "",
            "company_activity_type": getattr(user, "company_activity_type", None) or "",
            "sector_config": get_sector_config(getattr(user, "company_sector", None)),
            "sector_options": public_sector_options(),
            "onboarding_completed": user.onboarding_completed,
            "onboarding_dismissed": user.onboarding_dismissed,
            "workspace_operational": _workspace_operational_for_user(user),
            "is_admin": is_admin_user(user),
            **user_plan_info(user),
        }

    collaborator = read_session(request.cookies.get("session"), "collaborator", db)
    if collaborator:
        from .collaborators import collaborator_session
        return collaborator_session(collaborator, db.get(User, collaborator.user_id))

    driver_account = _read_driver_session(request.cookies.get("driver_session"), db)
    if driver_account:
        driver = db.get(Driver, driver_account.driver_id)
        return {
            "authenticated": True,
            "role": "driver",
            "redirect_url": _redirect_for_role("driver"),
            "email": driver_account.email,
            "driver_name": f"{driver.nome} {driver.cognome or ''}".strip() if driver else driver_account.email,
            "is_admin": False,
        }

    agent_account = _read_agent_session(request.cookies.get("agent_session"), db)
    if agent_account:
        agent = db.get(Agent, agent_account.agent_id)
        require_agents_enabled(db.get(User, agent.user_id) if agent else None)
        return {
            "authenticated": True,
            "role": "agent",
            "redirect_url": _redirect_for_role("agent"),
            "email": agent_account.email,
            "agent_name": f"{agent.nome} {agent.cognome or ''}".strip() if agent else agent_account.email,
            "is_admin": False,
        }

    return {"authenticated": False, "role": None, "is_admin": False}



PASSWORD_RESET_SAFE_MESSAGE = "Se l'email è associata a un account GiroFacile, riceverai un link per reimpostare la password."


def _driver_hash_password(password: str) -> str:
    # Compatibilità residua: il nuovo sistema usa hash_password/verify_password.
    return hashlib.sha256(password.encode()).hexdigest()


def _driver_session_token(account):
    return make_account_token('driver', account.id, account.password_hash)


def _agent_session_token(account):
    return make_account_token('agent', account.id, account.password_hash)


def _set_login_cookie_for_role(response: Response, role: str, account) -> None:
    # Cancella sempre le altre sessioni per evitare confusione tra ruoli.
    response.delete_cookie("session", path="/", domain=COOKIE_DOMAIN)
    response.delete_cookie("driver_session", path="/", domain=COOKIE_DOMAIN)
    response.delete_cookie("agent_session", path="/", domain=COOKIE_DOMAIN)
    if role == "collaborator":
        response.set_cookie("session", make_account_token("collaborator", account.id, credential(account)), **cookie_options(60 * 60 * 24 * 7))
    elif role == "admin":
        response.set_cookie("session", make_token(account.id, account.password_hash), **cookie_options(60 * 60 * 24 * 7))
    elif role == "driver":
        response.set_cookie("driver_session", _driver_session_token(account), **cookie_options(60 * 60 * 24 * 30))
    elif role == "agent":
        response.set_cookie("agent_session", _agent_session_token(account), **cookie_options(60 * 60 * 24 * 30))


def _redirect_for_role(role: str) -> str:
    if role == "driver":
        return "/driver"
    if role == "agent":
        return "/agent"
    return "/dashboard"


def _reset_display_for_account(account_type: str, account, db: Session) -> tuple[str, str]:
    if account_type == "user":
        return (account.company_name or account.username or "Account azienda", "Account azienda")
    if account_type == "driver":
        driver = db.get(Driver, account.driver_id)
        name = f"{driver.nome} {driver.cognome or ''}".strip() if driver else account.email
        return (name or "Autista", "Portale autista")
    if account_type == "agent":
        agent = db.get(Agent, account.agent_id)
        name = f"{agent.nome} {agent.cognome or ''}".strip() if agent else account.email
        return (name or "Agente", "Portale agente")
    if account_type == "collaborator":
        return (account.full_name, "Collaboratore aziendale")
    return (account.email, "Account GiroFacile")


def _password_context_for_account(account_type: str, account, db: Session) -> list[str]:
    if account_type == "collaborator":
        owner = db.get(User, account.user_id)
        return [account.full_name or "", account.email or "", owner.company_name if owner else ""]
    if account_type == "user":
        return [account.username or "", account.email or "", account.company_name or ""]
    if account_type == "driver":
        driver = db.get(Driver, account.driver_id)
        owner = db.get(User, driver.user_id) if driver and driver.user_id else None
        driver_name = f"{driver.nome} {driver.cognome or ''}".strip() if driver else ""
        return [driver_name, account.email or "", owner.company_name if owner else ""]
    if account_type == "agent":
        agent = db.get(Agent, account.agent_id)
        owner = db.get(User, agent.user_id) if agent and agent.user_id else None
        agent_name = f"{agent.nome} {agent.cognome or ''}".strip() if agent else ""
        return [agent_name, account.email or "", owner.company_name if owner else ""]
    return [getattr(account, "email", "") or ""]


RESET_ACCOUNT_MODELS = {
    "user": User,
    "driver": DriverAccount,
    "agent": AgentAccount,
    "collaborator": CompanyCollaborator,
}


def _lock_reset_account(db: Session, account_type: str, account_id: int):
    model = RESET_ACCOUNT_MODELS.get(account_type)
    if model is None:
        return None
    # Account first, then token rows, for issuance, reset and owner edits.
    return db.query(model).filter_by(id=account_id).with_for_update().populate_existing().first()


def _reset_account_matches(account, email: str, db: Session) -> bool:
    return bool(
        account
        and active_identity(account, db)
        and (email or "").strip().lower()
        and (email or "").strip().lower() == (account.email or "").strip().lower()
    )


def _invalidate_reset_tokens(db: Session, account_type: str, account_id: int) -> None:
    db.query(PasswordResetToken).filter(
        PasswordResetToken.account_type == account_type,
        PasswordResetToken.account_id == account_id,
        PasswordResetToken.used_at.is_(None),
    ).update({"used_at": utc_now()}, synchronize_session="fetch")


def _create_reset_token(db: Session, account_type: str, account_id: int, email: str) -> PasswordResetToken | None:
    account = _lock_reset_account(db, account_type, account_id)
    if not _reset_account_matches(account, email, db):
        return None
    token = secrets.token_urlsafe(48)
    prt = PasswordResetToken(
        account_type=account_type, account_id=account_id,
        email=email.strip().lower(), token=token,
        expires_at=utc_now() + timedelta(hours=1), used_at=None,
    )
    db.add(prt)
    return prt


def _find_reset_accounts(email: str, db: Session):
    email_norm = email.strip().lower()
    accounts = []
    user = db.query(User).filter(func.lower(User.email) == email_norm).first()
    if user:
        accounts.append(("user", user))
    driver_account = db.query(DriverAccount).filter(func.lower(DriverAccount.email) == email_norm).first()
    if driver_account and active_identity(driver_account, db):
        accounts.append(("driver", driver_account))
    agent_account = db.query(AgentAccount).filter(func.lower(AgentAccount.email) == email_norm).first()
    if agent_account and active_identity(agent_account, db):
        accounts.append(("agent", agent_account))
    collaborator = db.query(CompanyCollaborator).filter(func.lower(CompanyCollaborator.email) == email_norm).first()
    if collaborator and active_identity(collaborator, db):
        accounts.append(("collaborator", collaborator))
    return accounts


@router.post("/api/password-reset/request")
def request_password_reset(payload: dict, db: Session = Depends(get_db)):
    email = (payload.get("email") or "").strip().lower()
    if not email or "@" not in email:
        raise HTTPException(400, "Inserisci una email valida")

    accounts = _find_reset_accounts(email, db)
    if accounts:
        from ..services.email import send_password_reset
        for account_type, account in accounts:
            prt = _create_reset_token(db, account_type, account.id, email)
            if prt is None:
                continue
            display_name, account_label = _reset_display_for_account(account_type, account, db)
            reset_url = f"{_links_base_url(APP_BASE_URL, "app")}/reset-password/{prt.token}"
            try:
                send_password_reset(email, display_name, reset_url, account_label=account_label)
            except Exception as exc:
                print(f"[PASSWORD_RESET] Errore invio email a {email}: {exc}")
        db.commit()

    # Messaggio sempre uguale: non rivela se l'email esiste o meno.
    return {"ok": True, "message": PASSWORD_RESET_SAFE_MESSAGE}


# Compatibilità con la vecchia rotta: ora NON crea più ticket per l'admin.
@router.post("/api/support/password-reset-request")
def legacy_password_reset_request(payload: dict, db: Session = Depends(get_db)):
    return request_password_reset(payload, db)


@router.get("/api/password-reset/{token}")
def get_password_reset_info(token: str, db: Session = Depends(get_db)):
    prt = db.query(PasswordResetToken).filter(PasswordResetToken.token == token).first()
    if not prt or prt.used_at or utc_now() >= prt.expires_at:
        raise HTTPException(404, "Link non valido o scaduto")
    model = RESET_ACCOUNT_MODELS.get(prt.account_type)
    account = db.get(model, prt.account_id) if model else None
    if not _reset_account_matches(account, prt.email, db):
        raise HTTPException(404, "Link non valido o scaduto")
    return {
        "ok": True, "email": prt.email, "account_type": prt.account_type,
        "password_context": _password_context_for_account(prt.account_type, account, db),
    }


@router.post("/api/password-reset/confirm")
def confirm_password_reset(payload: dict, db: Session = Depends(get_db)):
    token = (payload.get("token") or "").strip()
    password = payload.get("password") or ""
    prt = db.query(PasswordResetToken).filter(PasswordResetToken.token == token).first()
    if not prt:
        raise HTTPException(400, "Link non valido o scaduto")
    token_id, account_type, account_id = prt.id, prt.account_type, prt.account_id
    account = _lock_reset_account(db, account_type, account_id)
    prt = db.query(PasswordResetToken).filter_by(id=token_id).with_for_update().populate_existing().first()
    if (
        not prt or prt.used_at or utc_now() >= prt.expires_at
        or prt.account_type != account_type or prt.account_id != account_id
    ):
        raise HTTPException(400, "Link non valido o scaduto")
    if not account or not active_identity(account, db):
        raise HTTPException(404, "Account non attivo")
    if not _reset_account_matches(account, prt.email, db):
        raise HTTPException(400, "Link non valido o scaduto")
    try:
        validate_password_strength(
            password,
            context_values=_password_context_for_account(account_type, account, db),
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    account.password_hash = hash_password(password)
    _invalidate_reset_tokens(db, account_type, account_id)
    db.commit()
    return {"ok": True, "message": "Password aggiornata correttamente. Ora puoi accedere con la nuova password."}


# -----------------------------------------------------------------------
# Profilo azienda + onboarding iniziale
# -----------------------------------------------------------------------
def _unload_setting(key, value):
    """Valore intero entro i limiti della formula del tempo di scarico."""
    low, high = UNLOAD_LIMITS[key]
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise HTTPException(422, "Tempo di scarico: inserisci numeri interi.")
    if isinstance(value, bool) or not low <= number <= high:
        raise HTTPException(422, f"Tempo di scarico: valore tra {low} e {high}.")
    return number


def _company_payload(user: User) -> dict:
    return {
        "company_name": user.company_name or user.username,
        "company_logo_url": company_logo_src(user),
        "company_brand_color": user.company_brand_color or "",
        "company_email": user.company_email or user.email or "",
        "company_phone": user.company_phone or "",
        "company_vat": user.company_vat or "",
        "company_fiscal_code": getattr(user, "company_fiscal_code", None) or "",
        "company_pec": getattr(user, "company_pec", None) or "",
        "company_sdi": getattr(user, "company_sdi", None) or "",
        "company_address": user.company_address or "",
        "company_city": user.company_city or "",
        "company_zip": user.company_zip or "",
        "company_country": user.company_country or "Italia",
        "company_legal_address": getattr(user, "company_legal_address", None) or "",
        "company_billing_address": getattr(user, "company_billing_address", None) or "",
        "company_sector": getattr(user, "company_sector", None) or "",
        "sector_config": get_sector_config(getattr(user, "company_sector", None)),
        "sector_options": public_sector_options(),
        "company_activity_type": getattr(user, "company_activity_type", None) or "",
        "company_size": getattr(user, "company_size", None) or "",
        "daily_deliveries": getattr(user, "daily_deliveries", None) or "",
        "has_time_windows": bool(getattr(user, "has_time_windows", True)),
        "needs_signature": bool(feature_enabled(user, 'has_delivery_signature') and getattr(user, "needs_signature", False)),
        "needs_photo_proof": delivery_preferences(user)['delivery_photo_required'],
        "features": delivery_preferences(user)['features'],
        "has_refrigerated_goods": bool(getattr(user, "has_refrigerated_goods", False)),
        "has_ztl": bool(getattr(user, "has_ztl", False)),
        "needs_tail_lift": bool(getattr(user, "needs_tail_lift", False)),
        **unload_settings(user),
        "account_email": user.email or "",
        "plan": user.plan,
        "plan_status": user.plan_status,
    }


@router.get("/api/account-profile")
def get_account_profile(user: User = Depends(current_user)):
    """Restituisce i dati reali dell'account salvati nel database.

    Il profilo account non deve dipendere dal localStorage del browser: email,
    nome utente e password sono informazioni condivise tra tutti i dispositivi.
    """
    return {
        "username": user.username or "",
        "email": user.email or "",
        "role": "Amministratore",
    }


@router.put("/api/account-profile")
def update_account_profile(payload: dict, user: User = Depends(current_user), db: Session = Depends(get_db)):
    expected_password_hash = user.password_hash
    user = _lock_reset_account(db, "user", user.id)
    if not user or user.password_hash != expected_password_hash:
        raise HTTPException(401, "Accedi di nuovo per aggiornare il profilo.")
    previous_email = (user.email or "").strip().lower()
    username = (payload.get("username") or user.username or "").strip()
    email = (payload.get("email") or "").strip().lower() or None

    if payload.get("new_password"):
        raise HTTPException(400, "Per cambiare la password usa la sezione Sicurezza del profilo.")

    if len(username) < 3:
        raise HTTPException(400, "Il nome account deve contenere almeno 3 caratteri")

    duplicate_username = db.query(User).filter(
        func.lower(User.username) == username.lower(),
        User.id != user.id,
    ).first()
    if duplicate_username:
        raise HTTPException(400, "Nome account già utilizzato")

    if email:
        ensure_login_email_available(db, email, "user", user.id)
        duplicate_user = db.query(User).filter(
            func.lower(User.email) == email,
            User.id != user.id,
        ).first()
        duplicate_driver = db.query(DriverAccount).filter(func.lower(DriverAccount.email) == email).first()
        duplicate_agent = db.query(AgentAccount).filter(func.lower(AgentAccount.email) == email).first()
        if duplicate_user or duplicate_driver or duplicate_agent:
            raise HTTPException(400, "Email già associata a un altro account")

    user.username = username
    user.email = email
    if previous_email != (email or ""):
        _invalidate_reset_tokens(db, "user", user.id)
    db.commit()
    db.refresh(user)
    return {
        "ok": True,
        "account": {
            "username": user.username or "",
            "email": user.email or "",
            "role": "Amministratore",
        },
    }


@router.post("/api/account-password/change")
def change_account_password(
    payload: dict,
    response: Response,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    user = _lock_reset_account(db, "user", user.id)
    if not user:
        raise HTTPException(401, "Accedi di nuovo per cambiare la password.")
    current_password = payload.get("current_password") or ""
    new_password = payload.get("new_password") or ""
    confirm_password = payload.get("confirm_password") or ""

    if not current_password:
        raise HTTPException(400, "Inserisci la password attuale.")
    if not verify_password(current_password, user.password_hash):
        raise HTTPException(400, "La password attuale non è corretta.")
    if new_password != confirm_password:
        raise HTTPException(400, "La conferma non coincide con la nuova password.")
    if verify_password(new_password, user.password_hash):
        raise HTTPException(400, "La nuova password deve essere diversa da quella attuale.")
    try:
        validate_password_strength(
            new_password,
            context_values=(user.username, user.email, user.company_name),
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    user.password_hash = hash_password(new_password)
    _invalidate_reset_tokens(db, "user", user.id)
    db.commit()

    # Le sessioni sono legate all'hash della credenziale: cambiando password,
    # tutte le sessioni precedenti diventano automaticamente non valide.
    response.delete_cookie("session", path="/", domain=COOKIE_DOMAIN)

    if user.email:
        try:
            from ..services.email import send_password_changed_notice
            send_password_changed_notice(user.email, user.username or user.company_name or "utente")
        except Exception as exc:
            print(f"[PASSWORD_CHANGE] Errore invio notifica a {user.email}: {exc}")

    return {
        "ok": True,
        "message": "Password aggiornata correttamente. Accedi di nuovo con la nuova password.",
        "reauthenticate": True,
    }


@router.get("/api/sector-config")
def get_sector_configuration(user: User = Depends(current_user)):
    return {
        "current": get_sector_config(getattr(user, "company_sector", None)),
        "options": public_sector_options(),
    }


@router.get("/api/company-profile")
def get_company_profile(user: User = Depends(current_user)):
    return _company_payload(user)


COMPANY_LOGO_MAX_BYTES = 1_500_000
COMPANY_LOGO_FORMATS = {"PNG": "png", "JPEG": "jpeg", "WEBP": "webp"}


def company_logo_src(user: User) -> str:
    """Indirizzo del logo da mostrare nel gestionale.

    Il logo incorporato (data URL, fino a 1,5 MB) non viaggia più dentro sessione e
    profilo: il browser lo scarica una volta da /api/company-logo e lo tiene in cache.
    Il parametro v cambia solo quando cambia il logo.
    """
    logo = user.company_logo_url or ""
    if logo.startswith("data:"):
        return "/api/company-logo?v=" + hashlib.sha256(logo.encode()).hexdigest()[:16]
    return logo


@router.get("/api/company-logo")
def get_company_logo(user: User = Depends(current_user)):
    logo = user.company_logo_url or ""
    if not logo.startswith("data:image/") or ";base64," not in logo:
        raise HTTPException(404, "Logo non presente")
    header, encoded = logo.split(",", 1)
    try:
        raw = base64.b64decode(encoded)
    except ValueError:
        raise HTTPException(404, "Logo non presente") from None
    return Response(raw, media_type=header[5:].split(";", 1)[0],
                    headers={"Cache-Control": "private, max-age=31536000, immutable",
                             "X-Content-Type-Options": "nosniff"})


def _validated_company_logo(value):
    """Logo aziendale: immagine PNG, JPEG o WebP incorporata (data URL), oppure vuoto per rimuoverlo."""
    if not value:
        return None
    error = HTTPException(400, "Logo non valido: carica un'immagine PNG, JPEG, WebP o SVG di massimo 1,5 MB.")
    if not isinstance(value, str) or not value.startswith("data:image/") or ";base64," not in value:
        raise error
    try:
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
        if len(raw) > COMPANY_LOGO_MAX_BYTES:
            raise ValueError
        from PIL import Image
        with Image.open(io.BytesIO(raw), formats=list(COMPANY_LOGO_FORMATS)) as image:
            fmt = image.format
            image.verify()
    except Exception:
        raise error from None
    if fmt not in COMPANY_LOGO_FORMATS:
        raise error
    return f"data:image/{COMPANY_LOGO_FORMATS[fmt]};base64," + base64.b64encode(raw).decode()


@router.put("/api/company-profile")
def update_company_profile(payload: dict, user: User = Depends(current_user), db: Session = Depends(get_db)):
    for preference, feature in (('needs_signature', 'has_delivery_signature'), ('needs_photo_proof', 'has_photo_proof')):
        if payload.get(preference):
            require_feature(user, feature)
    allowed = {
        "company_name", "company_logo_url", "company_brand_color", "company_email", "company_phone",
        "company_vat", "company_fiscal_code", "company_pec", "company_sdi",
        "company_address", "company_city", "company_zip", "company_country",
        "company_legal_address", "company_billing_address", "company_sector",
        "company_activity_type", "company_size", "daily_deliveries",
        "has_time_windows", "needs_signature", "needs_photo_proof",
        "has_refrigerated_goods", "has_ztl", "needs_tail_lift", "unload_by_packages",
        "unload_base_min", "unload_seconds_per_package"
    }
    from ..services.fiscal import validate_fiscal
    validate_fiscal(payload)
    if payload.get("company_logo_url") == company_logo_src(user):
        # Il modulo rimanda l'indirizzo del logo già salvato: nessuna modifica.
        payload = {key: value for key, value in payload.items() if key != "company_logo_url"}
    if "company_brand_color" in payload:
        try:
            payload = {**payload, "company_brand_color": normalize_brand_color(payload.get("company_brand_color"))}
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
    if "company_logo_url" in payload and payload.get("company_logo_url") != user.company_logo_url:
        payload = {**payload, "company_logo_url": _validated_company_logo(payload.get("company_logo_url"))}
    for key in allowed:
        if key in payload:
            value = payload.get(key)
            if isinstance(value, str):
                value = value.strip()
            if key == "company_sector":
                value = normalize_sector_key(value)
            # I booleani devono restare True/False: `value or None` trasformava
            # False in NULL e causava il 500 sulle colonne NOT NULL.
            if key in {"has_time_windows", "needs_signature", "needs_photo_proof", "has_refrigerated_goods", "has_ztl", "needs_tail_lift", "unload_by_packages"}:
                setattr(user, key, bool(value))
            elif key in UNLOAD_LIMITS:
                setattr(user, key, _unload_setting(key, value))
            else:
                setattr(user, key, value or None)
    if not user.company_country:
        user.company_country = "Italia"
    db.commit()
    db.refresh(user)
    return {"ok": True, "company": _company_payload(user)}


def _count_for_user(db: Session, model, user_id: int) -> int:
    return db.query(model).filter(model.user_id == user_id).count()


@router.get("/api/onboarding/status")
def onboarding_status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Stato configurazione iniziale azienda.

    v49: per i nuovi account l'area operativa resta volutamente pulita.
    Clienti, autisti, mezzi, pianificazione, storico e report vengono sbloccati
    solo quando l'azienda segna la configurazione come completata.
    """
    counts = {
        "deposits": _count_for_user(db, Deposit, user.id),
        "vehicles": _count_for_user(db, Vehicle, user.id),
        "drivers": _count_for_user(db, Driver, user.id),
        "customers": _count_for_user(db, Customer, user.id),
        "routes": _count_for_user(db, RoutePlan, user.id),
    }
    company_ready = bool((user.company_name or "").strip())
    settings_ready = True
    steps = [
        {"key": "company", "label": "Completa il profilo azienda", "done": company_ready, "tab": "company"},
        {"key": "settings", "label": "Configura le funzionalità utili", "done": settings_ready, "tab": "settings"},
    ]
    progress = sum(1 for s in steps if s["done"])
    return {
        "ok": True,
        "counts": counts,
        "steps": steps,
        "progress": progress,
        "total": len(steps),
        "percent": round(progress / len(steps) * 100),
        "completed": bool(user.onboarding_completed),
        "workspace_operational": _workspace_operational_for_user(user),
        "dismissed": bool(user.onboarding_dismissed),
        # Finché il primo giro non è programmato la guida è il tutor: la finestra di configurazione non si apre da sola.
        "tutor_pending": user.tutor_state != "completato",
    }


# -----------------------------------------------------------------------
# Tutor del primo giro: i passi si spuntano dai dati reali dell'azienda.
# -----------------------------------------------------------------------
TUTOR_STEPS = (
    ("company", "Profilo azienda"),
    ("deposit", "Deposito di partenza"),
    ("vehicle", "Il primo mezzo"),
    ("driver", "Un autista"),
    ("customer", "Il primo cliente"),
    ("route", "Calcolo del giro"),
    ("program", "Programmazione"),
)


def _tutor_models():
    # La guida pianifica il primo giro partendo dai clienti (non dagli ordini).
    return {"deposit": Deposit, "vehicle": Vehicle, "driver": Driver, "customer": Customer, "route": RoutePlan}


def _tutor_payload(user: User, db: Session) -> dict:
    models = _tutor_models()
    # tutor_baseline: ultimi id al riavvio in modalità prova (provvisoria) e passi saltati con «Avanti».
    baseline = user.tutor_baseline or {}
    skipped = set(baseline.get("skipped") or [])

    def created(key):
        model = models[key]
        return db.query(model.id).filter(model.user_id == user.id, model.id > int(baseline.get(key) or 0))

    routes = created("route")
    done = {
        "company": bool((user.company_name or "").strip() and (user.company_address or "").strip()),
        "deposit": created("deposit").first() is not None,
        "vehicle": created("vehicle").first() is not None,
        "driver": created("driver").first() is not None,
        "customer": created("customer").first() is not None,
        "route": routes.first() is not None,
        "program": routes.filter(RoutePlan.status != "bozza").first() is not None,
    }
    finished = done["program"] or all(done[key] or key in skipped for key, _ in TUTOR_STEPS)
    if finished and user.tutor_state != "completato":
        user.tutor_state = "completato"
        user.tutor_completed_at = utc_now()
        user.tutor_baseline = None
        db.commit()
    steps = [{"key": key, "label": label, "done": done[key], "skipped": key in skipped and not done[key]} for key, label in TUTOR_STEPS]
    current = None if user.tutor_state == "completato" else next((s["key"] for s in steps if not s["done"] and not s["skipped"]), None)
    return {
        "state": user.tutor_state or "attivo",
        "steps": steps,
        "current": current,
        "progress": sum(1 for step in steps if step["done"]),
        "total": len(steps),
    }


@router.get("/api/onboarding/tutor")
def tutor_status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _tutor_payload(user, db)


@router.post("/api/onboarding/tutor")
def update_tutor(payload: dict, user: User = Depends(current_user), db: Session = Depends(get_db)):
    action = payload.get("action")
    if action not in ("close", "resume", "restart", "skip", "test_route"):
        raise HTTPException(400, "Azione non valida")
    if action == "test_route":
        # Ultimo passo della guida: il primo giro è di prova e al posto della programmazione viene eliminato.
        if user.tutor_state is not None or _tutor_payload(user, db)["current"] != "program":
            raise HTTPException(409, "Il giro di prova è disponibile solo durante la guida.")
        from ..services.tutor_route import discard_test_route
        discard_test_route(db, user, int(payload.get("route_id") or 0))
        user.tutor_state = "completato"
        user.tutor_completed_at = utc_now()
        user.tutor_baseline = None
        db.commit()
    elif action == "skip":
        # «Avanti»: il passo corrente si salta e la guida passa al successivo.
        current = _tutor_payload(user, db)["current"]
        if current and user.tutor_state != "completato":
            baseline = dict(user.tutor_baseline or {})
            baseline["skipped"] = sorted(set(baseline.get("skipped") or []) | {current})
            user.tutor_baseline = baseline
            db.commit()
    elif action == "restart":
        # Provvisorio per le prove della guida: riparte da zero ignorando i dati già presenti.
        user.tutor_state = None
        user.tutor_completed_at = None
        user.tutor_baseline = {key: db.query(func.max(model.id)).filter(model.user_id == user.id).scalar() or 0
                               for key, model in _tutor_models().items()}
        db.commit()
    elif user.tutor_state != "completato":
        user.tutor_state = "chiuso" if action == "close" else None
        db.commit()
    return _tutor_payload(user, db)


@router.post("/api/onboarding/complete")
def complete_onboarding(user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.onboarding_completed = True
    user.onboarding_completed_at = utc_now()
    user.onboarding_dismissed = True
    db.commit()
    return {"ok": True}


@router.post("/api/onboarding/dismiss")
def dismiss_onboarding(user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.onboarding_dismissed = True
    db.commit()
    return {"ok": True}
