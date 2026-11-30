"""Abbonamenti Stripe in prova (sandbox) o reali (live). Stripe decide; i ritorni dal checkout non danno accesso."""
from datetime import datetime, timedelta, timezone
from ..core.clock import utc_now
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func

from ..core import config
from ..models import User, BillingInvoice, BillingPayment, Customer, Driver, Vehicle, Deposit
from .plan_catalog import PLAN_PRICES, PLAN_LIMITS, GRACE_DAYS


def utc(timestamp):
    return datetime.fromtimestamp(int(timestamp), timezone.utc).replace(tzinfo=None) if timestamp else None


def object_id(value):
    return value.get("id") if isinstance(value, dict) else value


def is_live():
    return config.BILLING_MODE == "live"


def billing_source():
    """Origine registrata sugli account: sandbox e reale non si mescolano mai."""
    return "stripe_live" if is_live() else "stripe_test"


# Un checkout non pagato scade da solo: Stripe non accetta meno di 30 minuti, si usa il minimo
# (31 per il margine tra il calcolo qui e la creazione su Stripe).
CHECKOUT_MINUTES = 31
# Stripe rifiuta una scadenza a meno di 30 minuti: sotto questa soglia la chiave salvata non si riusa.
CHECKOUT_MIN_SECONDS = 30 * 60 + 30


def checkout_open(user):
    """Pagina di pagamento Stripe ancora valida per questa azienda."""
    return bool(user.billing_checkout_id and user.billing_checkout_expires and user.billing_checkout_expires > utc_now())


def billing_available(user):
    if config.BILLING_MODE == "live":
        return True
    return config.BILLING_MODE == "test" and user.id in config.BILLING_TEST_USER_IDS


def has_current_subscription(user):
    """Abbonamento della modalità attiva: in live quello della sandbox non conta (su Stripe reale non esiste)."""
    return bool(user.stripe_subscription_id) and user.billing_source == billing_source()


def stripe_client(user=None):
    if config.BILLING_MODE not in ("test", "live"):
        raise HTTPException(503, "Acquisti non ancora disponibili")
    if user is not None and not billing_available(user):
        raise HTTPException(403, "Checkout di prova riservato agli account di collaudo")
    prefixes = ("sk_live_", "rk_live_") if is_live() else ("sk_test_", "rk_test_")
    if not config.STRIPE_SECRET_KEY.startswith(prefixes):
        raise HTTPException(503, "Chiave Stripe non adatta alla modalità di pagamento configurata")
    import stripe
    stripe.api_key = config.STRIPE_SECRET_KEY
    stripe.api_version = config.STRIPE_API_VERSION
    stripe.max_network_retries = 2
    return stripe


def stripe_dict(obj):
    """Normalize SDK 15 resources, including nested expanded objects."""
    return obj.to_dict() if hasattr(obj, "to_dict") else obj


def assert_test(obj):
    """L'oggetto Stripe deve appartenere alla modalità attiva (sandbox o reale)."""
    obj = stripe_dict(obj)
    if obj.get("livemode") is not is_live():
        raise HTTPException(400, "Oggetto Stripe di un'altra modalità di pagamento")
    return obj


def price_for(stripe, plan):
    if not isinstance(plan, str) or plan not in PLAN_PRICES:
        raise HTTPException(400, "Piano non valido")
    info = PLAN_PRICES[plan]
    if not info["stripe_price_id"]:
        raise HTTPException(503, "Prezzo Stripe non configurato per il piano")
    price = assert_test(stripe.Price.retrieve(info["stripe_price_id"]))
    recurring = price.get("recurring") or {}
    if (not price.get("active") or price.get("currency") != "eur"
            or price.get("unit_amount") != info["price_cents"]
            or recurring.get("interval") != "month" or recurring.get("interval_count") != 1):
        raise HTTPException(503, "Il prezzo Stripe non corrisponde al listino mensile GiroFacile")
    return price["id"]


def lock_user(db, user):
    return db.query(User).filter(User.id == user.id).with_for_update().populate_existing().one()


def retrieve_subscription(stripe, user):
    if not user.stripe_subscription_id or user.billing_source != billing_source():
        raise HTTPException(400, "Nessun abbonamento collegato")
    sub = assert_test(stripe.Subscription.retrieve(user.stripe_subscription_id, expand=["latest_invoice"]))
    if object_id(sub.get("customer")) != user.stripe_customer_id:
        raise HTTPException(409, "Abbonamento non associato all'azienda")
    return sub


def subscription_plan(sub):
    items = sub.get("items", {}).get("data", [])
    if len(items) != 1 or items[0].get("quantity", 1) != 1:
        raise HTTPException(409, "Struttura abbonamento non riconosciuta")
    price_id = object_id(items[0].get("price"))
    for key, info in PLAN_PRICES.items():
        if info["stripe_price_id"] and price_id == info["stripe_price_id"]:
            return key
    raise HTTPException(409, "Prezzo abbonamento non presente nel catalogo")


def sync_subscription(db, user, sub):
    sub = assert_test(sub)
    if object_id(sub.get("customer")) != user.stripe_customer_id:
        raise HTTPException(409, "Cliente Stripe non corrispondente")
    plan = subscription_plan(sub)
    status = sub.get("status")
    item = sub["items"]["data"][0]
    end = utc(item.get("current_period_end") or sub.get("current_period_end"))
    user.stripe_subscription_id = sub["id"]
    user.billing_source = billing_source()
    user.billing_cancel_at_period_end = bool(sub.get("cancel_at_period_end"))
    user.plan_expires_at = end
    if status == "active":
        invoice = sub.get("latest_invoice")
        if sub.get("pending_update"):
            # The previous paid plan stays usable while the upgrade is unpaid.
            return user
        # Never activate an unpaid upgrade or an invoice-based subscription.
        if sub.get("collection_method") != "charge_automatically" or not isinstance(invoice, dict) or not (
                invoice.get("status") == "paid" or discarded_change(invoice)):
            user.plan_status = "incomplete"
        else:
            user.plan = plan
            user.plan_status = "active"
            user.billing_grace_until = None
            if user.billing_pending_plan == plan:
                user.billing_pending_plan = None
    elif status in ("past_due", "unpaid"):
        # Only customers with a previously paid subscription receive grace.
        if user.plan_status in ("active", "past_due"):
            if user.billing_grace_until is None:
                invoice = sub.get("latest_invoice") or {}
                failed_at = utc(invoice.get("created")) if isinstance(invoice, dict) else None
                user.billing_grace_until = (failed_at or utc_now()) + timedelta(days=GRACE_DAYS)
            user.plan_status = "past_due"
        else:
            user.plan_status = "incomplete"
    else:
        user.plan_status = {"canceled": "cancelled", "unpaid": "expired", "incomplete_expired": "expired"}.get(status, "incomplete")
        user.billing_grace_until = None
    return user


def discarded_change(invoice):
    """Conguaglio di un cambio piano annullato: Stripe torna al piano già pagato.

    Un abbonamento Stripe «active» con addebito automatico ha già pagato il periodo in corso;
    la fattura annullata riguarda solo il cambio scartato, quindi non rende l'account incompleto.
    """
    return invoice.get("status") == "void" and invoice.get("billing_reason") == "subscription_update"


def invoice_plan_name(invoice):
    """Use the invoice's own prices, including Stripe's current pricing shape.

    Proration documents may contain more than one plan. Never relabel an old
    document from the company's current entitlement and never make API requests.
    """
    labels = []
    for line in (invoice.get("lines") or {}).get("data") or []:
        price = line.get("price") or ((line.get("pricing") or {}).get("price_details") or {}).get("price")
        price_id = object_id(price)
        for key, info in PLAN_PRICES.items():
            if price_id and info.get("stripe_price_id") == price_id:
                label = PLAN_LIMITS[key]["name"]
                if label not in labels:
                    labels.append(label)
    return " / ".join(labels) or None


def sync_invoice(db, user, invoice):
    invoice = assert_test(invoice)
    if object_id(invoice.get("customer")) != user.stripe_customer_id:
        raise HTTPException(409, "Documento non associato all'azienda")
    row = db.query(BillingInvoice).filter_by(stripe_invoice_id=invoice["id"]).first()
    if not row:
        row = BillingInvoice(user_id=user.id, stripe_invoice_id=invoice["id"], invoice_number=invoice.get("number") or invoice["id"])
        db.add(row)
    row.invoice_number = invoice.get("number") or invoice["id"]
    row.invoice_date = utc(invoice.get("created")) or utc_now()
    row.period_start, row.period_end = utc(invoice.get("period_start")), utc(invoice.get("period_end"))
    row.plan_name = invoice_plan_name(invoice) or row.plan_name or "Abbonamento"
    row.subtotal, row.total = (invoice.get("subtotal") or 0) / 100, (invoice.get("total") or 0) / 100
    row.vat_amount = sum(t.get("amount", 0) for t in (invoice.get("total_taxes") or invoice.get("total_tax_amounts") or [])) / 100
    row.currency, row.status, row.pdf_path, row.is_test = invoice.get("currency", "eur").upper(), invoice.get("status", "open"), invoice.get("invoice_pdf"), not is_live()
    db.flush()
    payment = db.query(BillingPayment).filter_by(user_id=user.id, transaction_id=invoice["id"]).first()
    if invoice.get("status") == "paid" or invoice.get("attempted"):
        if not payment:
            payment = BillingPayment(user_id=user.id, invoice_id=row.id, transaction_id=invoice["id"])
            db.add(payment)
        payment.amount = (invoice.get("amount_paid") or 0) / 100
        payment.currency, payment.payment_method, payment.is_test = row.currency, ("Stripe" if is_live() else "Stripe sandbox"), not is_live()
        payment.payment_status = "paid" if invoice.get("status") == "paid" else "failed"
        payment.paid_at = utc((invoice.get("status_transitions") or {}).get("paid_at"))


def reconcile(db, user, stripe=None):
    stripe = stripe or stripe_client(user)
    sub = retrieve_subscription(stripe, user)
    sync_subscription(db, user, sub)
    invoices = stripe.Invoice.list(customer=user.stripe_customer_id, subscription=sub["id"], limit=100)
    for invoice in invoices.auto_paging_iter():
        sync_invoice(db, user, invoice)
    return sub


def select_current_subscription(stripe, user):
    """Find the current subscription, including repurchases after cancellation."""
    if not user.stripe_customer_id or user.billing_source != billing_source():
        return
    subscriptions = stripe.Subscription.list(customer=user.stripe_customer_id, status="all", limit=100)
    candidates = (assert_test(s) for s in subscriptions.auto_paging_iter())
    active = [s for s in candidates if s.get("status") not in ("canceled", "incomplete_expired")]
    if len(active) > 1:
        raise HTTPException(409, "Più abbonamenti rilevati: contattare l'assistenza")
    if active:
        user.stripe_subscription_id = active[0]["id"]


def existing_subscription(db, user, stripe, plan):
    """The company already has a Stripe subscription: align it instead of opening a second checkout.

    Covers a checkout paid without returning to GiroFacile (webhook not received) and the
    renewal of a subscription waiting for payment, which is completed on Stripe's invoice page.
    """
    sub = reconcile(db, user, stripe)
    db.commit()
    current = subscription_plan(sub)
    name = PLAN_LIMITS[current]["name"]
    invoice = sub.get("latest_invoice")
    if (sub.get("status") in ("past_due", "unpaid", "incomplete") and isinstance(invoice, dict)
            and invoice.get("status") == "open" and invoice.get("hosted_invoice_url")):
        return {"payment_url": invoice["hosted_invoice_url"], "message": f"Completa il pagamento del piano {name}"}
    if user.plan_status == "active":
        if current == plan:
            return {"synced": True, "message": f"Il piano {name} è già attivo: stato aggiornato"}
        return {"synced": True, "message": f"L'abbonamento risulta sul piano {name}: stato aggiornato. Ora puoi cambiare piano"}
    raise HTTPException(409, "Abbonamento già presente: aggiorna lo stato o gestisci il piano")


def checkout(db, user, plan):
    stripe = stripe_client(user)
    user = lock_user(db, user)
    price = price_for(stripe, plan)
    if is_live() and user.stripe_customer_id and user.billing_source == "stripe_test":
        # Cliente creato nella sandbox: nell'account reale non esiste, se ne crea uno nuovo.
        user.stripe_customer_id = user.stripe_subscription_id = None
        user.billing_checkout_id = user.billing_checkout_url = user.billing_checkout_expires = user.billing_checkout_plan = None
    if user.stripe_customer_id and user.billing_source != billing_source():
        raise HTTPException(409, "Account storico: contattare l'assistenza per collegare l'abbonamento")
    if not user.stripe_customer_id:
        customer = assert_test(stripe.Customer.create(email=user.company_email or user.email,
            name=user.company_name or user.username, metadata={"user_id": str(user.id)},
            idempotency_key=f"gf-{config.BILLING_MODE}-customer-{user.id}"))
        user.stripe_customer_id, user.billing_source = customer["id"], billing_source()
        db.commit()
        user = lock_user(db, user)
    subs = stripe.Subscription.list(customer=user.stripe_customer_id, status="all", limit=100)
    for sub in subs.auto_paging_iter():
        sub = stripe_dict(sub)
        if sub.get("status") not in ("canceled", "incomplete_expired"):
            user.stripe_subscription_id = sub["id"]
            return existing_subscription(db, user, stripe, plan)
    if user.billing_checkout_id and not user.billing_checkout_id.startswith("pending_") and user.billing_checkout_expires and user.billing_checkout_expires > utc_now():
        session = assert_test(stripe.checkout.Session.retrieve(user.billing_checkout_id))
        if session.get("status") == "open":
            if (session.get("metadata") or {}).get("plan") == plan:
                return {"checkout_url": session["url"], "mode": config.BILLING_MODE}
            raise HTTPException(409, "Checkout già aperto per un altro piano. Annullalo prima di cambiare")
        if session.get("status") == "complete":
            raise HTTPException(409, "Checkout completato: aggiorna lo stato prima di un nuovo acquisto")
    # Creazione interrotta prima della risposta di Stripe: la scadenza salvata è ormai troppo vicina
    # (Stripe vuole almeno 30 minuti). Si recupera la sessione eventualmente creata, altrimenti si riparte.
    if (user.billing_checkout_id or "").startswith("pending_") and user.billing_checkout_expires \
            and utc_now() < user.billing_checkout_expires < utc_now() + timedelta(seconds=CHECKOUT_MIN_SECONDS):
        found = close_open_checkouts(stripe, user, keep_plan=plan)
        if found:
            user.billing_checkout_id, user.billing_checkout_url = found["id"], found["url"]
            user.billing_checkout_expires, user.billing_checkout_plan = utc(found["expires_at"]), plan
            db.commit()
            return {"checkout_url": found["url"], "mode": config.BILLING_MODE}
        user.billing_checkout_expires = None
    # Persist operation key before HTTP: retry after a crash cannot create two sessions.
    if not user.billing_checkout_expires or user.billing_checkout_expires <= utc_now():
        user.billing_checkout_id = "pending_" + uuid4().hex
        user.billing_checkout_plan = plan
        user.billing_checkout_expires = utc_now() + timedelta(minutes=CHECKOUT_MINUTES)
        db.commit()
        user = lock_user(db, user)
    key = user.billing_checkout_id
    if key.startswith("pending_") and user.billing_checkout_plan != plan:
        raise HTTPException(409, "Checkout in preparazione per un altro piano: annullalo prima di cambiare")
    if not key.startswith("pending_"):
        user.billing_checkout_expires = None
        db.commit()
        return checkout(db, user, plan)
    from ..core.links import base_url as _links_base_url
    base = _links_base_url(config.APP_BASE_URL, "app").rstrip("/")
    session = assert_test(stripe.checkout.Session.create(customer=user.stripe_customer_id,
        mode="subscription", payment_method_types=["card"], line_items=[{"price": price, "quantity": 1}],
        # Dati per la fattura: indirizzo e partita IVA restano sul cliente Stripe.
        billing_address_collection="required", tax_id_collection={"enabled": True},
        customer_update={"name": "auto", "address": "auto"},
        metadata={"user_id": str(user.id), "plan": plan}, subscription_data={"metadata": {"user_id": str(user.id)}},
        success_url=base + "/dashboard?checkout=success", cancel_url=base + "/dashboard?checkout=cancelled",
        expires_at=int(user.billing_checkout_expires.replace(tzinfo=timezone.utc).timestamp()), idempotency_key=key))
    user.billing_checkout_id, user.billing_checkout_url = session["id"], session["url"]
    user.billing_checkout_expires = utc(session["expires_at"])
    db.commit()
    return {"checkout_url": session["url"], "mode": config.BILLING_MODE}


def close_open_checkouts(stripe, user, keep_plan=None):
    """Chiude le pagine di pagamento aperte di questa azienda su Stripe.

    Con keep_plan restituisce, senza chiuderla, una sessione ancora valida per quel piano (la risposta
    persa di una creazione interrotta). Se una sessione non si chiude perché è appena stata pagata, si ferma.
    """
    kept = None
    for session in stripe.checkout.Session.list(customer=user.stripe_customer_id, status="open", limit=100).auto_paging_iter():
        session = assert_test(session)
        meta = session.get("metadata") or {}
        if meta.get("user_id") not in (None, str(user.id)):
            continue
        if (keep_plan and kept is None and meta.get("plan") == keep_plan
                and utc(session["expires_at"]) > utc_now() + timedelta(minutes=5)):
            kept = session
            continue
        try:
            stripe.checkout.Session.expire(session["id"])
        except Exception:
            raise HTTPException(409, "Un pagamento Stripe di questa azienda è appena stato completato: aggiorna lo stato e riprova")
    return kept


def release_for_manual_plan(user, purpose="prima dell'accesso gratuito"):
    """Prima di scollegare Stripe (accesso gratuito, piano manuale o eliminazione dell'azienda)
    nessuna pagina di pagamento resta valida.

    Chiude i checkout ancora aperti del cliente e rifiuta se su Stripe c'è un abbonamento che
    incasserebbe ancora o una fattura ancora pagabile: dopo lo scollegamento GiroFacile ne ignorerebbe gli eventi.
    """
    if not user.stripe_customer_id or user.billing_source != billing_source() or config.BILLING_MODE not in ("test", "live"):
        return
    stripe = stripe_client()
    for sub in stripe.Subscription.list(customer=user.stripe_customer_id, status="all", limit=100).auto_paging_iter():
        sub = assert_test(sub)
        if sub.get("status") not in ("canceled", "incomplete_expired") and not sub.get("cancel_at_period_end"):
            raise HTTPException(409, "Account collegato a un abbonamento Stripe ancora attivo: annullalo prima su Stripe")
    # Una fattura ancora pagabile (per esempio un rinnovo in ritardo con disdetta programmata) verrebbe
    # incassata senza più essere associata all'account: va prima annullata o incassata su Stripe.
    for status in ("open", "draft"):
        for invoice in stripe.Invoice.list(customer=user.stripe_customer_id, status=status, limit=100).auto_paging_iter():
            invoice = assert_test(invoice)
            raise HTTPException(409, f"Fattura Stripe {invoice.get('number') or invoice['id']} ancora da pagare: "
                                     f"annullala o incassala su Stripe {purpose}")
    # Solo dopo i controlli: si chiudono le pagine di checkout ancora aperte.
    close_open_checkouts(stripe, user)


def downgrade_excess(db, user, plan):
    from .plans import vehicle_usage, collaborator_usage
    result = []
    for model, key, label in ((Customer, "max_customers", "clienti"),
                              (Driver, "max_drivers", "autisti"), (Deposit, "max_deposits", "depositi")):
        count = db.query(model).filter(model.user_id == user.id, model.deleted_at.is_(None)).count()
        maximum = PLAN_LIMITS[plan][key]
        if maximum is not None and count > maximum:
            result.append(f"{label}: {count}/{maximum}")
    fleet = vehicle_usage(user, db, plan=plan)
    if fleet["over_limit"]:
        result.append(
            f"mezzi: {fleet['total_used']}/{fleet['total_limit']} totali; "
            f"{fleet['non_electric_used']}/{fleet['standard_limit']} non elettrici "
            f"({fleet['electric_bonus']} bonus elettrici)"
        )
    collaborators = collaborator_usage(user, db, plan=plan)
    if collaborators["over_limit"]:
        result.append(f"collaboratori: {collaborators['used']}/{collaborators['limit']}")
    return result


def pending_change(sub):
    """Cambio piano in attesa di pagamento (Stripe lo tiene 23 ore): piano richiesto e pagina per pagarlo."""
    pending = sub.get("pending_update")
    if not pending:
        return None
    items = pending.get("subscription_items") or []
    price_id = object_id(items[0].get("price")) if items else None
    plan = next((key for key, info in PLAN_PRICES.items() if price_id and info["stripe_price_id"] == price_id), None)
    invoice = sub.get("latest_invoice") if isinstance(sub.get("latest_invoice"), dict) else {}
    payable = invoice.get("status") == "open" and invoice.get("hosted_invoice_url")
    return {"plan": plan, "plan_name": PLAN_LIMITS[plan]["name"] if plan else None,
            "payment_url": invoice.get("hosted_invoice_url") if payable else None,
            "amount_due_cents": invoice.get("amount_due") if payable else None,
            "invoice_id": invoice.get("id") if invoice.get("status") == "open" else None,
            "expires_at": pending.get("expires_at")}


def discard_pending_change(stripe, user):
    """Annulla il cambio in attesa: la fattura del conguaglio viene annullata e Stripe scarta il cambio."""
    sub = retrieve_subscription(stripe, user)
    change = pending_change(sub)
    if not change:
        return False
    if change["invoice_id"]:
        stripe.Invoice.void_invoice(change["invoice_id"])
    sub = retrieve_subscription(stripe, user)
    if sub.get("pending_update"):
        raise HTTPException(409, "Il cambio in attesa non si è annullato: riprova tra qualche minuto o scrivi all'assistenza")
    return True


def change_preview(db, user, plan):
    stripe = stripe_client(user)
    user = lock_user(db, user)
    price = price_for(stripe, plan)
    sub = retrieve_subscription(stripe, user)
    current = subscription_plan(sub)
    # Stripe is the authority: a change paid outside GiroFacile must be visible before comparing plans.
    sync_subscription(db, user, sub)
    db.commit()
    change = pending_change(sub)
    if change:
        # Pagina del pagamento chiusa: si può riprendere il pagamento o annullare il cambio.
        return {"direction": "pending", **change, "subscription": sub}
    if sub.get("status") != "active" or sub.get("schedule"):
        raise HTTPException(409, "Completa o annulla prima il pagamento/cambio piano pendente")
    if plan == current:
        raise HTTPException(409, f"Il piano {PLAN_LIMITS[current]['name']} è già attivo sul tuo abbonamento: stato aggiornato")
    item = sub["items"]["data"][0]
    if PLAN_PRICES[plan]["price_cents"] < PLAN_PRICES[current]["price_cents"]:
        excess = downgrade_excess(db, user, plan)
        return {"direction": "downgrade", "amount_due_cents": 0, "effective_at": item.get("current_period_end"),
                "subscription": sub, "resources_over_limit": excess}
    timestamp = int(datetime.now(timezone.utc).timestamp())
    invoice = stripe.Invoice.create_preview(customer=user.stripe_customer_id, subscription=sub["id"],
        subscription_details={"items": [{"id": item["id"], "price": price}], "proration_date": timestamp, "proration_behavior": "always_invoice"})
    return {"direction": "upgrade", "amount_due_cents": invoice["amount_due"], "proration_date": timestamp, "subscription": sub}


def change_plan(db, user, plan, preview):
    stripe = stripe_client(user)
    user = lock_user(db, user)
    price = price_for(stripe, plan)
    sub = retrieve_subscription(stripe, user)
    if sub.get("status") != "active" or sub.get("pending_update") or (sub.get("schedule") and user.billing_pending_plan != plan):
        raise HTTPException(409, "Abbonamento non modificabile: aggiorna lo stato")
    item = sub["items"]["data"][0]
    current = subscription_plan(sub)
    if current == plan:
        raise HTTPException(409, f"Il piano {PLAN_LIMITS[current]['name']} è già attivo sul tuo abbonamento")
    if PLAN_PRICES[plan]["price_cents"] < PLAN_PRICES[current]["price_cents"]:
        if user.billing_pending_plan != plan or not user.billing_change_key:
            user.billing_change_key = uuid4().hex
        user.billing_pending_plan = plan
        db.commit()
        user = lock_user(db, user)
        sub = retrieve_subscription(stripe, user)
        schedule = (stripe.SubscriptionSchedule.retrieve(object_id(sub["schedule"])) if sub.get("schedule") else
                    stripe.SubscriptionSchedule.create(from_subscription=sub["id"], idempotency_key=f"gf-schedule-{sub['id']}-{user.billing_change_key}"))
        stripe.SubscriptionSchedule.modify(schedule["id"], end_behavior="release", phases=[
            {"start_date": schedule["current_phase"]["start_date"], "end_date": item["current_period_end"], "items": [{"price": object_id(item["price"]), "quantity": 1}]},
            {"items": [{"price": price, "quantity": 1}], "iterations": 1, "proration_behavior": "none"}],
            idempotency_key=f"gf-downgrade-{schedule['id']}-{plan}")
        user.billing_pending_plan = plan
        db.commit()
        return {"message": "Passaggio al piano inferiore programmato al rinnovo"}
    try:
        stamp = int(preview.get("proration_date") or 0)
    except (ValueError, TypeError, OverflowError):
        raise HTTPException(400, "Data del preventivo non valida")
    if not 0 <= int(datetime.now(timezone.utc).timestamp()) - stamp <= 300:
        raise HTTPException(409, "Preventivo scaduto: richiedi un nuovo riepilogo")
    invoice = stripe.Invoice.create_preview(customer=user.stripe_customer_id, subscription=sub["id"],
        subscription_details={"items": [{"id": item["id"], "price": price}], "proration_date": stamp, "proration_behavior": "always_invoice"})
    if invoice["amount_due"] != preview.get("amount_due_cents"):
        raise HTTPException(409, "Importo aggiornato: conferma un nuovo riepilogo")
    updated = stripe.Subscription.modify(sub["id"], items=[{"id": item["id"], "price": price}],
        payment_behavior="pending_if_incomplete", proration_behavior="always_invoice", proration_date=stamp,
        expand=["latest_invoice"], idempotency_key=f"gf-upgrade-{sub['id']}-{plan}-{stamp}")
    sync_subscription(db, user, updated)
    db.commit()
    latest = stripe_dict(updated).get("latest_invoice") or {}
    return {"message": "Cambio richiesto: il nuovo piano si attiva dopo il pagamento", "payment_url": latest.get("hosted_invoice_url")}


def cancel_or_resume(db, user, cancel):
    stripe = stripe_client(user)
    user = lock_user(db, user)
    sub = retrieve_subscription(stripe, user)
    if sub.get("schedule"):
        stripe.SubscriptionSchedule.release(object_id(sub["schedule"]))
    updated = stripe.Subscription.modify(sub["id"], cancel_at_period_end=cancel, expand=["latest_invoice"])
    user.billing_pending_plan = None
    user.billing_change_key = None
    sync_subscription(db, user, updated)
    db.commit()
    return {"message": "Disdetta a fine periodo registrata" if cancel else "Rinnovo automatico ripristinato"}
