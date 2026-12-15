"""Casella facoltativa dell'iscrizione (15/12/2026): con il consenso l'iscrizione va a Meta anche dal server."""
import hashlib

import pytest


class FakeResponse:
    def __init__(self, status=200, text='{"events_received":2}'):
        self.status_code, self.text = status, text


def test_events_carry_hashed_email_and_shared_event_id():
    from app.services import meta_conversions
    events = meta_conversions.signup_events(email=' Rossi@Example.com ', user_id=42, event_id='evt-1', ip='203.0.113.9',
                                            user_agent='Mozilla/5.0', fbc='fb.1.1797300000000.AbC', fbp='fb.1.1.2',
                                            base_url='https://girofacile.it/', now=1797300000)
    assert [e['event_name'] for e in events] == ['PageView', 'CompleteRegistration']
    for event in events:
        assert event['event_id'] == 'evt-1' and event['event_time'] == 1797300000 and event['action_source'] == 'website'
        # L'URL è quello della regola della conversione personalizzata «iscrizione girofacile».
        assert event['event_source_url'] == 'https://girofacile.it/dashboard?registrazione=ok'
        data = event['user_data']
        assert data['em'] == [hashlib.sha256(b'rossi@example.com').hexdigest()]
        assert data['external_id'] == [hashlib.sha256(b'42').hexdigest()]
        assert 'rossi' not in str(data).lower()  # l'email in chiaro non parte mai
        assert data['client_ip_address'] == '203.0.113.9' and data['fbc'] == 'fb.1.1797300000000.AbC' and data['fbp'] == 'fb.1.1.2'
    # Valori non validi o sconosciuti restano fuori.
    plain = meta_conversions.signup_events(email='a@b.it', user_id=1, event_id='e', ip='unknown', user_agent='', fbc='xyz', fbp=None)
    assert set(plain[0]['user_data']) == {'em', 'external_id'}


def test_nothing_is_sent_without_token(monkeypatch):
    from app.services import meta_conversions
    monkeypatch.delenv('META_CAPI_TOKEN', raising=False)
    monkeypatch.setattr(meta_conversions.requests, 'post', lambda *a, **k: pytest.fail('chiamata a Meta senza token'))
    assert meta_conversions.send_signup(email='a@b.it', user_id=1, event_id='e', ip=None, user_agent=None) is False


def test_send_uses_token_in_body_and_never_raises(monkeypatch):
    from app.services import meta_conversions
    monkeypatch.setenv('META_CAPI_TOKEN', 'token-di-prova')
    monkeypatch.delenv('META_PIXEL_ID', raising=False)
    monkeypatch.delenv('META_CAPI_TEST_CODE', raising=False)
    calls = []
    monkeypatch.setattr(meta_conversions.requests, 'post', lambda url, **kw: calls.append((url, kw)) or FakeResponse())
    assert meta_conversions.send_signup(email='a@b.it', user_id=1, event_id='e', ip='203.0.113.9', user_agent='UA') is True
    url, kw = calls[0]
    assert url == 'https://graph.facebook.com/v21.0/1444449421091767/events'
    assert 'params' not in kw and 'token' not in url  # il token non finisce nell'indirizzo né nei log
    assert kw['json']['access_token'] == 'token-di-prova' and len(kw['json']['data']) == 2
    # Errore di Meta o rete giù: l'iscrizione non si blocca.
    monkeypatch.setattr(meta_conversions.requests, 'post', lambda *a, **k: FakeResponse(400, '{"error":{}}'))
    assert meta_conversions.send_signup(email='a@b.it', user_id=1, event_id='e', ip=None, user_agent=None) is False

    def down(*a, **k):
        raise meta_conversions.requests.ConnectionError('rete giù')
    monkeypatch.setattr(meta_conversions.requests, 'post', down)
    assert meta_conversions.send_signup(email='a@b.it', user_id=1, event_id='e', ip=None, user_agent=None) is False


def test_signup_records_consent_and_sends_only_with_the_box(env, monkeypatch):
    from fastapi import Response
    from app.models import User
    from app.routers import auth
    from app.schemas import SignupIn
    from app.services import meta_conversions
    _, db, *_ = env
    monkeypatch.setattr(auth, 'ERROR_NOTIFICATIONS_EMAIL', '')
    sent = []
    monkeypatch.setattr(meta_conversions, 'send_signup', lambda **kw: sent.append(kw) or True)
    base = dict(company_name='Trasporti Meta', password='Orbit!River47Cedar#', company_address='Via Toledo, 15', company_city='Napoli')
    auth.signup(SignupIn(username='senza-casella', email='senza@example.com', **base), Response(), db)
    assert db.query(User).filter_by(username='senza-casella').one().meta_signup_consent_at is None
    assert not sent
    auth.signup(SignupIn(username='con-casella', email='Con@Example.com', meta_signup_consent=True, meta_event_id='evt-42',
                         meta_fbc='fb.1.1.click', **base), Response(), db)
    user = db.query(User).filter_by(username='con-casella').one()
    assert user.meta_signup_consent_at is not None
    assert len(sent) == 1 and sent[0]['email'] == 'con@example.com' and sent[0]['event_id'] == 'evt-42'
    assert sent[0]['user_id'] == user.id and sent[0]['fbc'] == 'fb.1.1.click'


from test_agents_feature import env  # noqa: E402,F401  (fixture)
