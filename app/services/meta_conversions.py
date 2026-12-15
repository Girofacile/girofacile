"""Iscrizione comunicata a Meta dal server (Conversions API), solo con il consenso dato nel modulo (15/12/2026).

Il pixel nel browser parte solo per chi accetta i cookie o spunta la casella dell'iscrizione, e il browser
interno di Facebook o un blocco pubblicità possono fermarlo. Il server manda gli stessi due eventi del
browser con lo stesso event_id, così Meta li conta una volta sola:
- PageView su /dashboard?registrazione=ok, la regola della conversione personalizzata «iscrizione girofacile»;
- CompleteRegistration, l'evento standard.

L'email viaggia solo come impronta SHA-256, come chiede Meta. Senza META_CAPI_TOKEN (token generato da
Gestione eventi → impostazioni del pixel → API Conversioni) non parte nulla: resta il solo pixel del browser.
Un errore di Meta non blocca mai l'iscrizione: viene solo registrato nel log.
"""
import hashlib
import logging
import os
import time

import requests

log = logging.getLogger(__name__)

PIXEL_ID_DEFAULT = '1444449421091767'
GRAPH_VERSION = 'v21.0'
SIGNUP_PATH = '/dashboard?registrazione=ok'


def _sha256(value: str) -> str:
    return hashlib.sha256(value.strip().lower().encode('utf-8')).hexdigest()


def _clean(value, limit=500):
    value = (value or '').strip()
    return value[:limit] or None


def signup_events(*, email, user_id, event_id, ip, user_agent, fbc=None, fbp=None, base_url='https://girofacile.it', now=None):
    """I due eventi da inviare a Meta per un'iscrizione (separato dall'invio per poterlo verificare)."""
    event_time = int(now if now is not None else time.time())
    user_data = {'em': [_sha256(email)], 'external_id': [_sha256(str(user_id))]}
    if _clean(ip) and ip != 'unknown':
        user_data['client_ip_address'] = ip.strip()
    if _clean(user_agent):
        user_data['client_user_agent'] = _clean(user_agent)
    if _clean(fbc) and fbc.startswith('fb.'):
        user_data['fbc'] = _clean(fbc)
    if _clean(fbp) and fbp.startswith('fb.'):
        user_data['fbp'] = _clean(fbp)
    url = base_url.rstrip('/') + SIGNUP_PATH
    common = {'event_time': event_time, 'event_id': _clean(event_id, 100), 'action_source': 'website',
              'event_source_url': url, 'user_data': user_data}
    return [dict(common, event_name='PageView'), dict(common, event_name='CompleteRegistration')]


def send_signup(**kwargs) -> bool:
    """Invia l'iscrizione a Meta. Restituisce True se Meta l'ha ricevuta, False se non configurato o in errore."""
    token = (os.getenv('META_CAPI_TOKEN') or '').strip()
    if not token:
        return False
    if not kwargs.get('event_id') or not kwargs.get('email'):
        return False
    pixel_id = (os.getenv('META_PIXEL_ID') or PIXEL_ID_DEFAULT).strip()
    # Token nel corpo della richiesta, non nell'indirizzo: così non finisce nei messaggi d'errore del log.
    payload = {'data': signup_events(**kwargs), 'access_token': token}
    test_code = (os.getenv('META_CAPI_TEST_CODE') or '').strip()
    if test_code:
        payload['test_event_code'] = test_code
    try:
        response = requests.post(f'https://graph.facebook.com/{GRAPH_VERSION}/{pixel_id}/events', json=payload, timeout=8)
        if response.status_code >= 400:
            log.warning('Meta Conversions API: iscrizione non ricevuta (%s) %s', response.status_code, response.text[:300])
            return False
        return True
    except requests.RequestException as exc:
        log.warning('Meta Conversions API non raggiungibile: %s', exc)
        return False
