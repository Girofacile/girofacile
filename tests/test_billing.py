"""Billing and operational quota regression tests; no external API or real DB."""
from datetime import datetime, timedelta, date, time
from app.core.clock import utc_now
from types import SimpleNamespace
import pytest
from fastapi import HTTPException
from test_agents_feature import env


@pytest.fixture
def billing_env(env):
    from app.routers.billing import router
    env[0].app.include_router(router)
    return env


def test_catalog_matches_approved_offer(billing_env):
    client, db, user, *_ = billing_env
    plans = client.get('/api/billing/plans').json()
    assert [p['price_eur'] for p in plans] == [29, 59, 99]
    assert [p['limits']['max_customers'] for p in plans] == [150, 500, 5000]
    assert [p['limits']['max_drivers'] for p in plans] == [3, 10, 50]
    assert [p['limits']['max_deposits'] for p in plans] == [1, 3, 20]
    assert [p['limits']['max_orders_per_month'] for p in plans] == [300, 1200, 6000]
    assert [p['limits']['max_collaborators'] for p in plans] == [2, 5, 10]
    assert [p['limits']['max_routes_per_month'] for p in plans] == [80, 250, 1200]
    assert all(p['limits']['max_deliveries_per_month'] is None for p in plans)
    assert [p['limits']['has_ai'] for p in plans] == [False, False, True]
    for feature in ('has_export', 'has_geocoding', 'has_mobile', 'has_collaborators'):
        assert all(p['limits'][feature] for p in plans)
    for feature in ('has_driver_chat','has_agents','has_reports','has_order_integrations','has_fleet_planning',
                    'has_customer_tracking','has_delivery_signature','has_photo_proof','has_pod_pdf'):
        assert [p['limits'][feature] for p in plans] == [False, True, True]


def test_old_plan_endpoint_cannot_activate_or_extend_trial(billing_env):
    client, db, user, *_ = billing_env
    user.plan_status = 'expired'; db.commit()
    before = (user.plan, user.plan_status, user.trial_ends_at)
    assert client.post('/api/billing/select-plan', json={'plan':'pro'}).status_code == 410
    assert (user.plan, user.plan_status, user.trial_ends_at) == before


@pytest.mark.parametrize('mode,key', [('disabled','sk_test_x'), ('live','sk_test_x'), ('live',''), ('test','sk_live_x'), ('test',''), ('produzione','sk_live_x')])
def test_real_payments_fail_closed(monkeypatch, mode, key):
    from app.core import config
    from app.services.billing import stripe_client
    monkeypatch.setattr(config,'BILLING_MODE',mode)
    monkeypatch.setattr(config,'STRIPE_SECRET_KEY',key)
    with pytest.raises(HTTPException): stripe_client()


def test_sandbox_is_not_available_to_customer_accounts(monkeypatch):
    from app.core import config
    from app.services.billing import stripe_client
    monkeypatch.setattr(config,'BILLING_MODE','test')
    monkeypatch.setattr(config,'BILLING_TEST_USER_IDS',{1})
    with pytest.raises(HTTPException) as exc: stripe_client(SimpleNamespace(id=2))
    assert exc.value.status_code == 403


def subscription(user, status='active', price='price_pro', paid=True):
    end = int((datetime.now() + timedelta(days=30)).timestamp())
    return {'id':'sub_test', 'customer':user.stripe_customer_id, 'livemode':False,
            'status':status, 'collection_method':'charge_automatically', 'cancel_at_period_end':False,
            'items':{'data':[{'id':'si_test','quantity':1,'price':{'id':price},'current_period_end':end}]},
            'latest_invoice':{'status':'paid' if paid else 'open', 'created':int(datetime.now().timestamp())}}


def configure_prices(monkeypatch):
    from app.services.plan_catalog import PLAN_PRICES
    for key in PLAN_PRICES:
        monkeypatch.setitem(PLAN_PRICES[key], 'stripe_price_id', 'price_' + key)


def test_payment_sync_and_grace_cannot_be_extended_by_retries(billing_env, monkeypatch):
    from app.services.billing import sync_subscription
    from app.services.plans import get_user_plan_status
    _, db, user, *_ = billing_env
    configure_prices(monkeypatch)
    user.stripe_customer_id='cus_test'
    sync_subscription(db, user, subscription(user))
    assert user.plan == 'pro' and user.billing_source == 'stripe_test'
    sync_subscription(db, user, subscription(user, 'past_due'))
    grace = user.billing_grace_until
    assert get_user_plan_status(user) == 'past_due'
    sync_subscription(db, user, subscription(user, 'past_due'))
    assert user.billing_grace_until == grace
    user.billing_grace_until=utc_now()-timedelta(seconds=1)
    assert get_user_plan_status(user) == 'expired'
    sync_subscription(db, user, subscription(user))
    assert user.billing_grace_until is None and user.plan_status == 'active'


def test_unpaid_initial_and_pending_upgrade_do_not_grant_new_plan(billing_env, monkeypatch):
    from app.services.billing import sync_subscription
    _, db, user, *_ = billing_env
    configure_prices(monkeypatch)
    user.stripe_customer_id='cus_test'; user.plan='starter'; user.plan_status='trial'
    sync_subscription(db, user, subscription(user, paid=False))
    assert user.plan == 'starter' and user.plan_status == 'incomplete'
    user.plan_status='active'
    sub = subscription(user, price='price_starter', paid=False); sub['pending_update']={'expires_at':1}
    sync_subscription(db, user, sub)
    assert user.plan=='starter' and user.plan_status=='active'


def make_route(db, user, deliveries=1, status='bozza'):
    from app.models import RoutePlan, Delivery
    route=RoutePlan(user_id=user.id,nome='Quota',data_giro=date.today(),orario_partenza=time(8),status=status)
    db.add(route);db.flush()
    for _ in range(deliveries):
        db.add(Delivery(route_plan_id=route.id,cliente_nome='Test',indirizzo='Test'))
    db.commit();db.refresh(route)
    return route


def test_starting_routes_does_not_consume_route_quota(billing_env, monkeypatch):
    # La quota giri si consuma alla programmazione (calcolo col traffico), non all'avvio.
    from app.services.usage_limits import start_route_usage, usage_summary
    from app.services.plan_catalog import PLAN_LIMITS
    _, db, user, *_ = billing_env
    monkeypatch.setitem(PLAN_LIMITS['business'],'max_routes_per_month',1)
    route=make_route(db,user,status='programmato')  # solo un giro programmato si avvia
    assert usage_summary(db,user)['routes']['used'] == 0
    start_route_usage(db,route);db.commit()
    start_route_usage(db,route);db.commit()
    route.status='annullato';db.commit();db.delete(route);db.commit()
    # SQLite may reuse IDs, so choose a distinct ID as PostgreSQL sequences do.
    next_route=make_route(db,user,status='programmato');next_route.id=500;db.commit()
    start_route_usage(db,next_route);db.commit()
    assert next_route.status=='in_corso'


def test_deleted_customer_keeps_its_slot_until_month_end(billing_env, monkeypatch):
    from datetime import timedelta
    from app.core.clock import utc_now
    from app.models import Customer
    from app.services.plans import check_customer_limit, customers_in_use
    from app.services.plan_catalog import PLAN_LIMITS
    from app.services.usage_limits import usage_summary
    _, db, user, *_ = billing_env
    base = customers_in_use(user, db)  # l'ambiente di prova parte già con qualche cliente
    monkeypatch.setitem(PLAN_LIMITS['business'],'max_customers',base+2)
    def customer(name, deleted_at=None):
        db.add(Customer(user_id=user.id, nome=name, indirizzo='Via Roma 1', deleted_at=deleted_at)); db.commit()
    customer('Attivo')
    customer('Eliminato oggi', utc_now())
    customer('Eliminato mesi fa', utc_now()-timedelta(days=62))
    assert customers_in_use(user, db) == base+2
    assert usage_summary(db, user)['resources']['customers']['used'] == base+2
    with pytest.raises(HTTPException) as exc:
        check_customer_limit(user, db)
    assert 'eliminati questo mese' in exc.value.detail


def test_route_quota_counts_scheduled_routes_once_and_keeps_cancelled(billing_env, monkeypatch):
    from app.services.plans import check_monthly_route_quota, consume_route_quota, monthly_route_usage
    from app.services.plan_catalog import PLAN_LIMITS
    _, db, user, *_ = billing_env
    monkeypatch.setitem(PLAN_LIMITS['business'],'max_routes_per_month',2)
    first, second = make_route(db,user), make_route(db,user)
    assert check_monthly_route_quota(user,db,[first.id]) == [first.id]
    consume_route_quota(user,db,[first.id]); db.commit()
    # Riprogrammare lo stesso giro non consuma un altro giro.
    assert check_monthly_route_quota(user,db,[first.id]) == []
    consume_route_quota(user,db,[first.id]); db.commit()
    assert monthly_route_usage(user,db)['used'] == 1
    # Un giro annullato ed eliminato resta contato: il costo del traffico c'è stato.
    first.status='annullato'; db.commit(); db.delete(first); db.commit()
    consume_route_quota(user,db,[second.id]); db.commit()
    assert monthly_route_usage(user,db)['used'] == 2
    third=make_route(db,user); third.id=900; db.commit()
    with pytest.raises(HTTPException) as exc:
        check_monthly_route_quota(user,db,[third.id])
    assert exc.value.status_code == 403 and 'Quota mensile giri raggiunta: 2/2' in exc.value.detail


def test_multi_route_programming_needs_room_for_every_route(billing_env, monkeypatch):
    from app.services.plans import check_monthly_route_quota, consume_route_quota
    from app.services.plan_catalog import PLAN_LIMITS
    _, db, user, *_ = billing_env
    monkeypatch.setitem(PLAN_LIMITS['business'],'max_routes_per_month',3)
    done=make_route(db,user); consume_route_quota(user,db,[done.id]); db.commit()
    routes=[make_route(db,user) for _ in range(3)]
    with pytest.raises(HTTPException) as exc:
        check_monthly_route_quota(user,db,[r.id for r in routes])
    assert 'richiede 3 giri' in exc.value.detail
    assert check_monthly_route_quota(user,db,[r.id for r in routes[:2]]) == [r.id for r in routes[:2]]


def test_program_endpoint_blocks_before_paid_traffic(billing_env, monkeypatch):
    from app.routers import routes as routes_router
    from app.services.plans import consume_route_quota
    from app.services.plan_catalog import PLAN_LIMITS
    client, db, user, *_ = billing_env
    client.app.include_router(routes_router.router)
    monkeypatch.setitem(PLAN_LIMITS['business'],'max_routes_per_month',1)
    done=make_route(db,user); consume_route_quota(user,db,[done.id]); db.commit()
    route=make_route(db,user)
    calls=[]
    monkeypatch.setattr(routes_router,'enrich_final_route',lambda *a,**k:calls.append(a))
    monkeypatch.setattr(routes_router,'lock_route_resources',lambda *a,**k:None,raising=False)
    response=client.post(f'/api/routes/{route.id}/program',json={})
    assert response.status_code == 403, response.text
    assert 'Quota mensile giri' in response.json()['detail'] and not calls


def test_deliveries_have_no_monthly_cap_and_expiry_preserves_running_routes(billing_env, monkeypatch):
    from app.services.usage_limits import start_route_usage
    from app.services.plan_catalog import PLAN_LIMITS
    _, db, user, *_ = billing_env
    monkeypatch.setitem(PLAN_LIMITS['business'],'max_deliveries_per_month',1)
    route=make_route(db,user,2,status='programmato')
    start_route_usage(db,route);db.commit()
    user.plan_status='expired';db.commit()
    next_route=make_route(db,user,2)
    with pytest.raises(HTTPException): start_route_usage(db,next_route)
    db.rollback()
    legacy=make_route(db,user,status='in_corso')
    start_route_usage(db,legacy);db.commit()
    assert legacy.started_at is not None


def test_ai_only_pro_without_monthly_cap(billing_env, monkeypatch):
    from app.services import ai_assistant
    _, db, user, *_ = billing_env
    monkeypatch.setattr(ai_assistant,'ai_enabled',lambda db:True)
    for plan in ('starter','business'):
        user.plan=plan
        with pytest.raises(HTTPException): ai_assistant.ensure_company_ai_allowed(user,db)
    user.plan='pro'
    ai_assistant.ensure_company_ai_allowed(user,db)


def test_expired_company_is_read_only_but_can_export(billing_env):
    from app.services.usage_limits import guard_company_write
    from app.services.plans import require_feature
    _, db, user, *_=billing_env
    user.plan='starter';user.plan_status='expired'
    request=lambda method,path:SimpleNamespace(method=method,url=SimpleNamespace(path=path))
    guard_company_write(request('GET','/api/customers'),user)
    guard_company_write(request('POST','/api/billing/create-checkout-session'),user)
    require_feature(user,'has_export')
    with pytest.raises(HTTPException):guard_company_write(request('POST','/api/customers'),user)


def test_downgrade_checks_existing_resources(billing_env, monkeypatch):
    from app.services.billing import downgrade_excess
    from app.services.plan_catalog import PLAN_LIMITS
    _, db, user, *_=billing_env
    monkeypatch.setitem(PLAN_LIMITS['starter'],'max_customers',0)
    assert downgrade_excess(db,user,'starter')==['clienti: 1/0']


def test_invoice_sync_is_idempotent_and_test_receipts_are_marked(billing_env):
    from app.services.billing import sync_invoice
    from app.models import BillingInvoice, BillingPayment
    _,db,user,*_=billing_env
    user.stripe_customer_id='cus_test'
    invoice={'id':'in_test','customer':'cus_test','livemode':False,'status':'paid','total':9900,'subtotal':9900,'amount_paid':9900,'currency':'eur','created':100,'status_transitions':{'paid_at':100}}
    sync_invoice(db,user,invoice);db.commit();sync_invoice(db,user,invoice);db.commit()
    assert db.query(BillingInvoice).count()==1
    payment=db.query(BillingPayment).one()
    assert payment.is_test and payment.amount==99


def test_invoice_download_is_tenant_scoped(billing_env):
    from app.models import BillingInvoice
    client,db,user,other,*_=billing_env
    invoice=BillingInvoice(user_id=other.id,invoice_number='other',stripe_invoice_id='in_other')
    db.add(invoice);db.commit()
    assert client.get(f'/api/billing/invoices/{invoice.id}/download').status_code==404


def test_notifications_are_deduplicated(billing_env, monkeypatch):
    from app.services import billing_notices
    _,db,user,*_=billing_env
    user.plan_status='trial';user.trial_ends_at=utc_now()+timedelta(days=2);user.email='test@example.test';db.commit()
    sent=[];monkeypatch.setattr(billing_notices,'_send',lambda *args,**kw:sent.append(args) or True)
    assert billing_notices.send_due_notices(db,send=False)['sent']==0
    assert not sent
    billing_notices.send_due_notices(db,send=True)
    billing_notices.send_due_notices(db,send=True)
    assert len(sent)==1


def test_webhook_rejects_bad_signature_and_live_events(billing_env, monkeypatch):
    from app.services import billing
    from app.core import config
    client,*_=billing_env
    monkeypatch.setattr(config,'STRIPE_WEBHOOK_SECRET','whsec_test')
    def invalid(*args): raise ValueError('bad signature')
    fake=SimpleNamespace(Webhook=SimpleNamespace(construct_event=invalid))
    monkeypatch.setattr(billing,'stripe_client',lambda *a:fake)
    assert client.post('/api/billing/webhook',content=b'x').status_code==400
    fake.Webhook.construct_event=lambda *a:{'livemode':True}
    assert client.post('/api/billing/webhook',content=b'x').status_code==400


def test_webhook_duplicates_and_stale_events_use_current_state(billing_env, monkeypatch):
    from app.services import billing
    from app.core import config
    from app.models import BillingEvent
    client,db,user,*_=billing_env
    user.billing_source='stripe_test';user.stripe_customer_id='cus_test';user.stripe_subscription_id='sub_test';db.commit()
    monkeypatch.setattr(config,'BILLING_MODE','test')
    monkeypatch.setattr(config,'BILLING_TEST_USER_IDS',{user.id});monkeypatch.setattr(config,'STRIPE_WEBHOOK_SECRET','whsec_test')
    event={'id':'evt_old','livemode':False,'type':'customer.subscription.updated','data':{'object':{'id':'sub_test','customer':'cus_test','status':'active'}}}
    fake=SimpleNamespace(Webhook=SimpleNamespace(construct_event=lambda *a:event),
        Subscription=SimpleNamespace(list=lambda **k:SimpleNamespace(auto_paging_iter=lambda:iter([]))))
    monkeypatch.setattr(billing,'stripe_client',lambda *a:fake)
    calls=[]
    def reconcile(db,user,stripe):calls.append(1);user.plan_status='cancelled'
    monkeypatch.setattr(billing,'reconcile',reconcile)
    assert client.post('/api/billing/webhook',content=b'x').status_code==200
    assert client.post('/api/billing/webhook',content=b'x').json()['duplicate']
    assert user.plan_status=='cancelled' and len(calls)==1
    assert db.query(BillingEvent).count()==1


def test_checkout_is_reused_and_redirect_does_not_activate(billing_env, monkeypatch):
    from app.services import billing
    client,db,user,*_=billing_env
    user.plan_status='trial';user.stripe_customer_id='cus_test';user.billing_source='stripe_test';db.commit()
    configure_prices(monkeypatch)
    sessions={};calls=[]
    def create_session(**kwargs):
        calls.append(kwargs)
        session={'id':'cs_test','livemode':False,'status':'open','url':'https://checkout.stripe.com/test',
                 'metadata':kwargs['metadata'],'expires_at':kwargs['expires_at']}
        sessions['cs_test']=session
        return session
    fake=SimpleNamespace(Price=SimpleNamespace(retrieve=lambda id:{'id':id,'livemode':False,'active':True,'currency':'eur','unit_amount':9900,'recurring':{'interval':'month','interval_count':1}}),
        Subscription=SimpleNamespace(list=lambda **k:SimpleNamespace(auto_paging_iter=lambda:iter([]))),
        checkout=SimpleNamespace(Session=SimpleNamespace(create=create_session,retrieve=lambda id:sessions[id])))
    monkeypatch.setattr(billing,'stripe_client',lambda *a:fake)
    first=client.post('/api/billing/create-checkout-session',json={'plan':'pro'})
    assert first.status_code==200,first.text
    assert client.post('/api/billing/create-checkout-session',json={'plan':'pro'}).json()==first.json()
    assert len(calls)==1 and user.plan_status=='trial' and user.plan=='business'
    # Il checkout scade da solo dopo il minimo accettato da Stripe e lo stato dice che è aperto.
    import time
    assert 30*60 < calls[0]['expires_at'] - time.time() <= 31*60 + 5
    state=client.get('/api/billing/my-plan').json()['billing']
    assert state['checkout_open'] is True and state['checkout_plan']=='pro'


def test_no_open_checkout_hides_cancel(billing_env):
    client,db,user,*_=billing_env
    state=client.get('/api/billing/my-plan').json()['billing']
    assert state['checkout_open'] is False and state['checkout_plan'] is None
    user.billing_checkout_id,user.billing_checkout_expires='cs_old',utc_now()-timedelta(minutes=1);db.commit()
    assert client.get('/api/billing/my-plan').json()['billing']['checkout_open'] is False


def existing_subscription_stripe(sub, sessions):
    no_items=lambda **k:SimpleNamespace(auto_paging_iter=lambda:iter([]))
    return SimpleNamespace(
        Subscription=SimpleNamespace(list=lambda **k:SimpleNamespace(auto_paging_iter=lambda:iter([sub])),retrieve=lambda *a,**k:sub),
        Invoice=SimpleNamespace(list=no_items),
        checkout=SimpleNamespace(Session=SimpleNamespace(create=lambda **k:sessions.append(k))))


def test_checkout_with_paid_subscription_syncs_instead_of_new_checkout(billing_env,monkeypatch):
    # Checkout pagato senza tornare in GiroFacile: il piano locale era rimasto Business.
    from app.services import billing
    client,db,user,*_=billing_env
    configure_prices(monkeypatch)
    user.billing_source='stripe_test';user.stripe_customer_id='cus_test';user.plan='business';user.plan_status='active';db.commit()
    monkeypatch.setattr(billing,'price_for',lambda *a:'price_pro')
    sessions=[]
    monkeypatch.setattr(billing,'stripe_client',lambda *a:existing_subscription_stripe(subscription(user),sessions))
    result=client.post('/api/billing/create-checkout-session',json={'plan':'pro'})
    assert result.status_code==200,result.text
    assert result.json()['synced'] and 'già attivo' in result.json()['message'] and not sessions
    db.refresh(user)
    assert user.plan=='pro' and user.plan_status=='active' and user.stripe_subscription_id=='sub_test'


def test_renewal_of_unpaid_subscription_opens_invoice_payment(billing_env,monkeypatch):
    from app.services import billing
    client,db,user,*_=billing_env
    configure_prices(monkeypatch)
    user.billing_source='stripe_test';user.stripe_customer_id='cus_test';user.plan='business';user.plan_status='past_due';db.commit()
    monkeypatch.setattr(billing,'price_for',lambda *a:'price_business')
    sub=subscription(user,'past_due',price='price_business',paid=False)
    sub['latest_invoice']['hosted_invoice_url']='https://invoice.stripe.com/rinnovo'
    sessions=[]
    monkeypatch.setattr(billing,'stripe_client',lambda *a:existing_subscription_stripe(sub,sessions))
    result=client.post('/api/billing/create-checkout-session',json={'plan':'business'})
    assert result.status_code==200,result.text
    assert result.json()['payment_url']=='https://invoice.stripe.com/rinnovo' and not sessions


def test_checkout_blocks_existing_subscription_not_payable(billing_env,monkeypatch):
    from app.services import billing
    client,db,user,*_=billing_env
    configure_prices(monkeypatch)
    user.billing_source='stripe_test';user.stripe_customer_id='cus_test';db.commit()
    monkeypatch.setattr(billing,'price_for',lambda *a:'price_pro')
    sessions=[]
    monkeypatch.setattr(billing,'stripe_client',lambda *a:existing_subscription_stripe(subscription(user,'incomplete',paid=False),sessions))
    assert client.post('/api/billing/create-checkout-session',json={'plan':'pro'}).status_code==409
    assert not sessions


def test_change_preview_syncs_plan_paid_outside_girofacile(billing_env,monkeypatch):
    from app.services import billing
    client,db,user,*_=billing_env
    configure_prices(monkeypatch)
    user.billing_source='stripe_test';user.stripe_customer_id='cus_test';user.stripe_subscription_id='sub_test'
    user.plan='business';user.plan_status='active';db.commit()
    fake=SimpleNamespace(Subscription=SimpleNamespace(retrieve=lambda *a,**k:subscription(user)))
    monkeypatch.setattr(billing,'stripe_client',lambda *a:fake);monkeypatch.setattr(billing,'price_for',lambda *a:'price_pro')
    result=client.post('/api/billing/change-preview',json={'plan':'pro'})
    assert result.status_code==409 and 'Pro è già attivo' in result.json()['detail']
    db.refresh(user)
    assert user.plan=='pro' and user.plan_status=='active'


def test_upgrade_requires_matching_quote_and_uses_pending_payment(billing_env,monkeypatch):
    from app.services import billing
    client,db,user,*_=billing_env
    configure_prices(monkeypatch)
    user.billing_source='stripe_test';user.stripe_customer_id='cus_test';user.stripe_subscription_id='sub_test';db.commit()
    current=subscription(user,price='price_business')
    calls=[]
    def modify(id,**kwargs):
        calls.append(kwargs)
        result=dict(current);result['pending_update']={'expires_at':1};result['latest_invoice']={'status':'open','hosted_invoice_url':'https://invoice.stripe.com/test'}
        return result
    fake=SimpleNamespace(Subscription=SimpleNamespace(retrieve=lambda *a,**k:current,modify=modify),Invoice=SimpleNamespace(create_preview=lambda **k:{'amount_due':2000}))
    monkeypatch.setattr(billing,'stripe_client',lambda *a:fake);monkeypatch.setattr(billing,'price_for',lambda *a:'price_pro')
    preview=client.post('/api/billing/change-preview',json={'plan':'pro'}).json()
    result=client.post('/api/billing/change-plan',json={**preview,'plan':'pro','amount_due_cents':1})
    assert result.status_code==409 and not calls
    assert client.post('/api/billing/change-plan',json={**preview,'plan':'pro'}).status_code==200
    assert calls[0]['payment_behavior']=='pending_if_incomplete'
    assert calls[0]['proration_behavior']=='always_invoice'
    assert user.plan=='business' and user.plan_status=='active'


def test_downgrade_is_scheduled_without_changing_current_entitlement(billing_env,monkeypatch):
    from app.services import billing
    client,db,user,*_=billing_env
    configure_prices(monkeypatch)
    user.billing_source='stripe_test';user.stripe_customer_id='cus_test';user.stripe_subscription_id='sub_test';db.commit()
    current=subscription(user,price='price_business')
    calls=[]
    fake=SimpleNamespace(Subscription=SimpleNamespace(retrieve=lambda *a,**k:current),
        SubscriptionSchedule=SimpleNamespace(create=lambda **k:{'id':'sched_test','current_phase':{'start_date':100}},modify=lambda id,**k:calls.append(k)))
    monkeypatch.setattr(billing,'stripe_client',lambda *a:fake);monkeypatch.setattr(billing,'price_for',lambda *a:'price_starter')
    assert client.post('/api/billing/change-plan',json={'plan':'starter'}).status_code==200
    assert user.plan=='business' and user.billing_pending_plan=='starter'
    assert calls[0]['phases'][0]['end_date']==current['items']['data'][0]['current_period_end']
    assert calls[0]['phases'][1]['items'][0]['price']=='price_starter'


def test_cancel_resume_and_suspension(billing_env,monkeypatch):
    from app.services import billing
    from app.services.plans import get_user_plan_status
    client,db,user,*_=billing_env
    configure_prices(monkeypatch)
    user.billing_source='stripe_test';user.stripe_customer_id='cus_test';user.stripe_subscription_id='sub_test';db.commit()
    current=subscription(user,price='price_business')
    def modify(id,**kwargs):current['cancel_at_period_end']=kwargs['cancel_at_period_end'];return current
    fake=SimpleNamespace(Subscription=SimpleNamespace(retrieve=lambda *a,**k:current,modify=modify))
    monkeypatch.setattr(billing,'stripe_client',lambda *a:fake)
    assert client.post('/api/billing/cancel').status_code==200
    assert user.billing_cancel_at_period_end and get_user_plan_status(user)=='active'
    assert client.post('/api/billing/resume').status_code==200
    assert not user.billing_cancel_at_period_end
    user.billing_suspended=True
    billing.sync_subscription(db,user,current)
    assert get_user_plan_status(user)=='cancelled'


def test_export_includes_only_own_data_after_expiry(billing_env):
    import io,zipfile
    from app.models import Customer
    client,db,user,other,*_=billing_env
    db.add(Customer(user_id=other.id,nome='PRIVATE_OTHER_COMPANY',indirizzo='PRIVATE'))
    user.plan_status='expired';db.commit()
    result=client.get('/api/billing/data-export')
    assert result.status_code==200
    with zipfile.ZipFile(io.BytesIO(result.content)) as archive:
        customers=archive.read('customers.csv').decode('utf-8-sig')
        assert 'Esistente' in customers and 'PRIVATE_OTHER_COMPANY' not in customers


def test_started_route_backfill_preserves_dates_and_is_idempotent(billing_env):
    from app.services.usage_limits import backfill_started_routes
    from app.models import RouteUsage
    _,db,user,*_=billing_env
    route=make_route(db,user,status='in_corso')
    before=(user.plan,user.plan_status,user.trial_ends_at)
    backfill_started_routes(db);backfill_started_routes(db)
    assert db.query(RouteUsage).count()==1
    assert route.status=='in_corso' and (user.plan,user.plan_status,user.trial_ends_at)==before


def test_existing_database_adds_billing_columns_without_changing_accounts(billing_env):
    import ast
    from pathlib import Path
    import sqlalchemy
    from app.database import Base
    from app.models import User
    _,db,user,*_=billing_env
    user.plan_status='trial';user.trial_ends_at=datetime(2027,1,15);db.commit()
    user_id=user.id
    engine=db.get_bind();db.close()
    with engine.begin() as conn:
        for column in ('billing_source','billing_suspended','billing_grace_until','billing_cancel_at_period_end','billing_pending_plan','billing_checkout_plan','billing_change_key','billing_checkout_id','billing_checkout_url','billing_checkout_expires'):
            conn.execute(sqlalchemy.text(f'ALTER TABLE users DROP COLUMN {column}'))
        conn.execute(sqlalchemy.text('ALTER TABLE billing_invoices DROP COLUMN is_test'))
        conn.execute(sqlalchemy.text('ALTER TABLE billing_payments DROP COLUMN is_test'))
    tree=ast.parse(Path('app/legacy_schema.py').read_text(encoding='utf-8'))
    fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='migrate_database')
    namespace={**vars(sqlalchemy),'Base':Base,'engine':engine}
    exec(compile(ast.Module(body=[fn],type_ignores=[]),'app/legacy_schema.py','exec'),namespace)
    namespace['migrate_database']();namespace['migrate_database']()
    restored=db.get(User,user_id)
    assert restored.plan=='business' and restored.plan_status=='trial'
    assert restored.trial_ends_at==datetime(2027,1,15) and restored.billing_source is None
    assert not restored.billing_suspended


def test_repurchase_selects_new_subscription_after_cancellation(billing_env):
    from app.services.billing import select_current_subscription
    _,db,user,*_=billing_env
    user.stripe_customer_id='cus_test';user.billing_source='stripe_test';user.stripe_subscription_id='sub_old'
    fake=SimpleNamespace(Subscription=SimpleNamespace(list=lambda **k:SimpleNamespace(auto_paging_iter=lambda:iter([
        {'id':'sub_old','status':'canceled','livemode':False}, {'id':'sub_new','status':'active','livemode':False}]))))
    select_current_subscription(fake,user)
    assert user.stripe_subscription_id=='sub_new'


def test_sdk_resources_are_normalized_recursively(billing_env, monkeypatch):
    import stripe
    from app.services.billing import assert_test, sync_subscription, sync_invoice
    _, db, user, *_ = billing_env
    configure_prices(monkeypatch)
    user.stripe_customer_id = 'cus_sdk'
    obj = stripe.StripeObject.construct_from(subscription(user), 'sk_test_fake')
    normalized = assert_test(obj)
    assert isinstance(normalized, dict)
    assert isinstance(normalized['latest_invoice'], dict)
    sync_subscription(db, user, obj)
    assert user.plan == 'pro' and user.plan_status == 'active'
    invoice = stripe.StripeObject.construct_from({'id': 'in_sdk', 'customer': 'cus_sdk',
        'livemode': False, 'status': 'paid', 'amount_paid': 9900, 'total': 9900,
        'total_taxes': None, 'status_transitions': {'paid_at': 1700000000}}, 'sk_test_fake')
    sync_invoice(db, user, invoice)
    db.flush()


@pytest.mark.parametrize('line', [
    {'price': {'id': 'price_starter'}},
    {'pricing': {'price_details': {'price': 'price_starter'}}},
])
def test_invoice_plan_comes_from_historical_price_after_upgrade(billing_env, monkeypatch, line):
    from app.services.billing import sync_invoice
    from app.models import BillingInvoice
    _, db, user, *_ = billing_env
    configure_prices(monkeypatch)
    user.stripe_customer_id = 'cus_test'
    user.plan = 'starter'
    invoice = {'id': 'in_historical', 'customer': 'cus_test', 'livemode': False,
               'status': 'paid', 'lines': {'data': [line]}, 'total': 2900}
    sync_invoice(db, user, invoice)
    db.commit()
    user.plan = 'pro'
    db.commit()
    sync_invoice(db, user, invoice)
    db.commit()
    assert db.query(BillingInvoice).one().plan_name == 'Starter'
    # A historical document first imported after the upgrade is identified too.
    invoice['id'] = 'in_first_import_after_upgrade'
    sync_invoice(db, user, invoice)
    db.commit()
    assert {row.plan_name for row in db.query(BillingInvoice).all()} == {'Starter'}


def test_invoice_missing_price_preserves_snapshot_without_guessing_current_plan(billing_env):
    from app.services.billing import sync_invoice
    from app.models import BillingInvoice
    _, db, user, *_ = billing_env
    user.stripe_customer_id = 'cus_test'
    user.plan = 'pro'
    invoice = {'id': 'in_unknown_plan', 'customer': 'cus_test', 'livemode': False, 'status': 'paid'}
    sync_invoice(db, user, invoice)
    db.commit()
    row = db.query(BillingInvoice).one()
    assert row.plan_name == 'Abbonamento'
    row.plan_name = 'Starter'
    db.commit()
    sync_invoice(db, user, invoice)
    db.commit()
    assert row.plan_name == 'Starter'


def test_proration_invoice_lists_both_historical_plans(monkeypatch):
    from app.services.billing import invoice_plan_name
    configure_prices(monkeypatch)
    assert invoice_plan_name({'lines': {'data': [
        {'price': {'id': 'price_starter'}},
        {'pricing': {'price_details': {'price': {'id': 'price_pro'}}}},
    ]}}) == 'Starter / Pro'


@pytest.mark.parametrize('days', [0, 1, 7, 14, 30])
def test_public_javascript_catalogue_uses_runtime_trial_days(billing_env, days):
    from app.models import SaaSPlatformSetting
    import json
    client, db, *_ = billing_env
    db.add(SaaSPlatformSetting(key='trial_days', value=str(days)))
    db.commit()
    response = client.get('/api/billing/catalog.js')
    assert response.status_code == 200
    script = response.text
    catalogue = json.loads(script.split('window.GF_PLANS = ', 1)[1].split(';', 1)[0])
    assert all(plan['trial_days'] == days for plan in catalogue.values())
    assert 'no-cache' in response.headers['cache-control']


def test_ai_monitor_marks_unknown_models_instead_of_showing_free_calls(billing_env, monkeypatch):
    import json
    from app.services import ai_assistant as ai
    from app.services.api_usage import api_cost_dashboard
    from app.models import ApiUsageLog
    _, db, user, *_ = billing_env
    monkeypatch.setattr(ai, 'ai_enabled', lambda _: True)
    monkeypatch.setattr(ai, 'get_ai_key', lambda _: 'test-only-key')
    model = ['uncatalogued-model']
    monkeypatch.setattr(ai, 'get_ai_model', lambda _: model[0])
    monkeypatch.setattr(ai.requests, 'post', lambda *a, **kw: SimpleNamespace(
        status_code=200, json=lambda: {'choices': [{'message': {'content': 'Testo'}}],
                                     'usage': {'prompt_tokens': 1000000, 'completion_tokens': 1000000}}))
    result = ai.run_ai_text(db, task='report_summary', system_prompt='test', user_prompt='test', user_id=user.id)
    assert result['estimated_cost_eur'] is None
    log = db.query(ApiUsageLog).filter_by(provider='openai').one()
    assert json.loads(log.meta_json)['cost_status'] == 'unknown_model'
    model[0] = 'gpt-4o-mini'
    assert ai.run_ai_text(db, task='report_summary', system_prompt='test', user_prompt='test', user_id=user.id)['estimated_cost_eur'] == 0.75
    dashboard = api_cost_dashboard(db)
    service = next(row for row in dashboard['services'] if row['key'] == 'openai')
    assert service['calls_month'] == 2 and service['errors_month'] == 0
    assert service['estimated_cost'] is None and service['projected_cost'] is None
    assert service['unpriced_calls'] == 1 and service['known_cost_subtotal'] == 0.75
    assert service['currency'] == 'EUR'
    assert dashboard['cost_estimate_complete'] is False
    assert dashboard['unpriced_calls'] == 1
    assert any('senza tariffa' in alert['message'] for alert in dashboard['alerts'])
