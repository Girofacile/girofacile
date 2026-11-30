"""Checkout Stripe: nessuna pagina di pagamento valida dopo l'eliminazione e scadenza mai sotto i 30 minuti."""
import time
from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.core.clock import utc_now
from test_agents_feature import env  # noqa: F401  (fixture)
from test_billing import billing_env, configure_prices  # noqa: F401  (fixture)

ADMIN = {"username": "owner", "role": "superadmin", "permissions": {"all": True}}


def fake_stripe(open_sessions, created, expired, fail_expire=False):
    def create(**kwargs):
        created.append(kwargs)
        return {'id': 'cs_new', 'livemode': False, 'status': 'open', 'url': 'https://checkout.stripe.com/new',
                'metadata': kwargs['metadata'], 'expires_at': kwargs['expires_at']}

    def expire(session_id):
        if fail_expire:
            raise RuntimeError('session complete')
        expired.append(session_id)

    pages = lambda **k: SimpleNamespace(auto_paging_iter=lambda: iter(list(open_sessions)))
    none = lambda **k: SimpleNamespace(auto_paging_iter=lambda: iter([]))
    return SimpleNamespace(
        Price=SimpleNamespace(retrieve=lambda id: {'id': id, 'livemode': False, 'active': True, 'currency': 'eur',
                                                   'unit_amount': 9900, 'recurring': {'interval': 'month', 'interval_count': 1}}),
        Subscription=SimpleNamespace(list=none),
        Invoice=SimpleNamespace(list=lambda **k: SimpleNamespace(auto_paging_iter=lambda: iter([]))),
        checkout=SimpleNamespace(Session=SimpleNamespace(create=create, expire=expire, list=pages,
                                                         retrieve=lambda id: {'id': id, 'livemode': False, 'status': 'expired'})))


def session(user, plan, minutes=29):
    return {'id': 'cs_lost', 'livemode': False, 'status': 'open', 'url': 'https://checkout.stripe.com/lost',
            'metadata': {'user_id': str(user.id), 'plan': plan}, 'expires_at': int(time.time()) + minutes * 60}


def interrupted(db, user, minutes_left=29):
    user.plan_status = 'trial'; user.stripe_customer_id = 'cus_test'; user.billing_source = 'stripe_test'
    user.billing_checkout_id = 'pending_vecchia'; user.billing_checkout_plan = 'pro'
    user.billing_checkout_expires = utc_now() + timedelta(minutes=minutes_left)
    db.commit()


def test_interrupted_checkout_retried_late_gets_a_valid_expiry(billing_env, monkeypatch):
    from app.services import billing
    client, db, user, *_ = billing_env
    configure_prices(monkeypatch)
    interrupted(db, user)
    created, expired = [], []
    monkeypatch.setattr(billing, 'stripe_client', lambda *a: fake_stripe([], created, expired))
    response = client.post('/api/billing/create-checkout-session', json={'plan': 'pro'})
    assert response.status_code == 200, response.text
    assert len(created) == 1 and created[0]['idempotency_key'] != 'pending_vecchia'
    assert created[0]['expires_at'] - time.time() >= 30 * 60


def test_interrupted_checkout_reuses_the_session_stripe_already_created(billing_env, monkeypatch):
    from app.services import billing
    client, db, user, *_ = billing_env
    configure_prices(monkeypatch)
    interrupted(db, user)
    created, expired = [], []
    monkeypatch.setattr(billing, 'stripe_client', lambda *a: fake_stripe([session(user, 'pro')], created, expired))
    response = client.post('/api/billing/create-checkout-session', json={'plan': 'pro'})
    assert response.json()['checkout_url'] == 'https://checkout.stripe.com/lost'
    assert created == [] and expired == [] and user.billing_checkout_id == 'cs_lost'


def test_cancel_after_interruption_closes_stripe_sessions_without_creating(billing_env, monkeypatch):
    from app.services import billing
    client, db, user, *_ = billing_env
    configure_prices(monkeypatch)
    interrupted(db, user)
    created, expired = [], []
    monkeypatch.setattr(billing, 'stripe_client', lambda *a: fake_stripe([session(user, 'pro')], created, expired))
    response = client.post('/api/billing/cancel-checkout')
    assert response.status_code == 200, response.text
    assert created == [] and expired == ['cs_lost'] and user.billing_checkout_id is None


def test_deleting_a_company_closes_its_open_checkout_first(billing_env, monkeypatch):
    from app.core import config
    from app.models import User
    from app.routers.admin_users import admin_delete_user
    from app.services import billing
    _, db, user, *_ = billing_env
    monkeypatch.setattr(config, 'BILLING_MODE', 'test')
    user.stripe_customer_id = 'cus_test'; user.billing_source = 'stripe_test'; user.plan_status = 'trial'
    user.billing_checkout_id = 'cs_lost'; db.commit()
    user_id = user.id
    created, expired = [], []
    monkeypatch.setattr(billing, 'stripe_client', lambda *a: fake_stripe([session(user, 'pro', 60)], created, expired, fail_expire=True))
    with pytest.raises(HTTPException) as error:
        admin_delete_user(user_id, db, ADMIN)
    assert error.value.status_code == 409 and db.get(User, user_id) is not None
    monkeypatch.setattr(billing, 'stripe_client', lambda *a: fake_stripe([session(user, 'pro', 60)], created, expired))
    assert admin_delete_user(user_id, db, ADMIN) == {'ok': True}
    assert expired == ['cs_lost']
    db.expire_all()
    assert db.get(User, user_id) is None
