"""Consenso cookie, pixel di Meta e tag di Google Ads: partono solo dopo «Accetta».

Pagine servite dai file del progetto (nessun server): la landing mostra il banner, «Rifiuta» non
carica nulla da Meta, «Accetta» carica il pixel e registra la visita; l'area riservata non mostra
il banner e invia solo l'evento di registrazione a chi ha accettato.
"""
import mimetypes
import pathlib

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
BASE = "http://girofacile.test"
OUTPUT = ROOT / "test-results" / "cookie-consent"


def serve(route):
    url = route.request.url
    if "facebook" in url or "googletagmanager" in url:
        return route.fulfill(status=200, content_type="application/javascript", body="")
    path = url.removeprefix(BASE).split("?")[0].split("#")[0]
    if path in ("", "/"):
        path = "/static/landing/index.html"
    file = ROOT / path.lstrip("/")
    if file.is_file():
        return route.fulfill(status=200, body=file.read_bytes(), content_type=mimetypes.guess_type(file.name)[0] or "application/octet-stream")
    return route.fulfill(status=200, content_type="application/javascript", body="window.GF_PLANS={};") if path.startswith("/api/") else route.fulfill(status=404, body="")


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for width in (390, 1440):
            context = browser.new_context(viewport={"width": width, "height": 900})
            context.route("**/*", serve)
            meta = []
            context.on("request", lambda r: meta.append(r.url) if "facebook" in r.url or "googletagmanager" in r.url else None)
            page = context.new_page()
            page.goto(BASE + "/")
            banner = page.locator("#gfConsentBanner")
            # All'arrivo la pagina è libera: la finestra compare solo al primo scorrimento (05/12/2026).
            page.wait_for_timeout(500)
            assert not banner.count(), "finestra prima dello scorrimento"
            page.mouse.move(width // 2, 300)
            page.mouse.wheel(0, 300)
            banner.wait_for(state="visible")
            # La selezione va sulla finestra, non sul link alla Cookie Policy.
            assert page.evaluate("document.activeElement.id") == "gfConsentBanner"
            # Finestra in fondo allo schermo e bloccante: Esc non la chiude; il titolo della pagina resta visibile sopra.
            assert page.evaluate("document.getElementById('gfConsentBanner').matches(':modal')")
            box = banner.bounding_box()
            assert abs(box["y"] + box["height"] - 900) <= 1 and box["width"] >= width - 1, box
            assert page.evaluate("getComputedStyle(document.getElementById('gfConsentBanner'), '::backdrop').backgroundColor") in ("rgba(0, 0, 0, 0)", "transparent")
            page.keyboard.press("Escape"); page.keyboard.press("Escape")
            page.wait_for_timeout(200)
            assert page.evaluate("document.getElementById('gfConsentBanner').open"), "chiusa senza scelta"
            assert not meta and page.evaluate("typeof window.fbq") == "undefined", "pixel prima del consenso"
            page.screenshot(path=str(OUTPUT / f"banner-{width}.png"))
            assert page.evaluate("document.documentElement.scrollWidth - innerWidth") <= 0
            # Rifiuta: niente pixel, nemmeno ricaricando.
            banner.get_by_role("button", name="Rifiuta").click()
            assert not banner.count()
            page.reload()
            page.wait_for_timeout(300)
            assert not page.locator("#gfConsentBanner").count() and not meta
            # Preferenze cookie dal piè di pagina, poi Accetta: pixel caricato e visita registrata.
            page.get_by_role("button", name="Preferenze cookie").click()
            page.locator("#gfConsentBanner").get_by_role("button", name="Accetta").click()
            page.wait_for_timeout(300)
            assert any("fbevents.js" in url for url in meta)
            assert page.evaluate("typeof window.fbq") == "function"
            # Google Ads: caricato solo dopo Accetta, con l'ID dell'account.
            assert any("gtag/js?id=AW-18607070271" in url for url in meta), meta
            assert page.evaluate("dataLayer.some(c => c[0] === 'config' && c[1] === 'AW-18607070271')")
            assert not page.evaluate("dataLayer.some(c => c[0] === 'event' && c[1] === 'conversion')"), "conversione sulla landing"
            # Area riservata: nessun banner né visita; l'evento di registrazione parte (consenso già dato).
            meta.clear()
            page.goto(BASE + "/static/dashboard/index.html")
            page.wait_for_timeout(500)
            assert not page.locator("#gfConsentBanner").count()
            assert not meta, meta
            assert page.evaluate("GFMarketing.track('CompleteRegistration')") is True
            assert any("fbevents.js" in url for url in meta)
            # Arrivo dopo l'iscrizione: visita registrata, poi il tag sparisce dall'indirizzo.
            meta.clear()
            page.goto(BASE + "/static/dashboard/index.html?registrazione=ok")
            page.wait_for_timeout(300)
            assert any("fbevents.js" in url for url in meta)
            assert page.evaluate("fbq.queue.some(c => c[0] === 'track' && c[1] === 'PageView')")
            assert any("gtag/js?id=AW-18607070271" in url for url in meta), meta
            # Conversione «Registrazione» di Google Ads: una sola, con l'etichetta dell'account.
            assert page.evaluate("dataLayer.some(c => c[0] === 'event' && c[1] === 'conversion' && c[2].send_to === 'AW-18607070271/d133CLD5lMMdEL-4xahF' && c[2].value === 1 && c[2].currency === 'EUR')"), "conversione Google Ads mancante"
            page.wait_for_function("!location.search.includes('registrazione')", timeout=4000)
            context.close()
            # Registrazione aperta senza una scelta (clic su «Prova gratis» senza scorrere la landing):
            # la finestra compare subito, prima dei campi; con una scelta già salvata non ricompare.
            context = browser.new_context(viewport={"width": width, "height": 900})
            context.route("**/*", serve)
            page = context.new_page()
            page.goto(BASE + "/static/dashboard/index.html")
            page.wait_for_timeout(500)
            assert not page.locator("#gfConsentBanner").count(), "finestra sul login"
            page.evaluate("toggleSignup(true)")
            page.locator("#gfConsentBanner").wait_for(state="visible")
            assert page.evaluate("document.getElementById('gfConsentBanner').matches(':modal')")
            page.screenshot(path=str(OUTPUT / f"registrazione-{width}.png"))
            page.locator("#gfConsentBanner").get_by_role("button", name="Accetta").click()
            page.evaluate("toggleSignup(false); toggleSignup(true)")
            page.wait_for_timeout(200)
            assert not page.locator("#gfConsentBanner").count(), "finestra ripetuta dopo la scelta"
            context.close()
        browser.close()
    print("PASS: consenso cookie a 390/1440 — finestra in fondo bloccante, Rifiuta senza pixel, Accetta con pixel e Google Ads, area riservata senza banner, finestra all'apertura della registrazione")


if __name__ == "__main__":
    main()
