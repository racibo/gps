# GPS — prywatne udostępnianie lokalizacji

Pierwsza wersja serwisu do odbierania pozycji z aplikacji OwnTracks i wyświetlania ich na prywatnej mapie.

## Co zawiera MVP

- odbiór lokalizacji OwnTracks w trybie HTTP,
- zapis ostatniej pozycji każdego urządzenia w Netlify Blobs,
- prywatny odczyt pozycji po tokenie,
- mapa Leaflet + OpenStreetMap,
- prosty interfejs PWA.

To jest wersja testowa dla jednego zaufanego zestawu danych logowania. Nie udostępniaj tokenów ani haseł. Przed zapraszaniem znajomych trzeba dodać indywidualne konta/klucze, zarządzanie dostępem i możliwość odwoływania zaproszeń.

## Wdrożenie w Netlify

1. Zaimportuj repozytorium `racibo/gps` z GitHub.
2. Ustaw:
   - Build command: puste
   - Publish directory: `.`
3. W Netlify → Site configuration → Environment variables dodaj:
   - `OWNTRACKS_USER` — login dla OwnTracks
   - `OWNTRACKS_PASSWORD` — długie, losowe hasło dla OwnTracks
   - `VIEWER_TOKEN` — osobny, długi, losowy token do otwierania mapy
4. Wdróż ponownie po dodaniu zmiennych.

Netlify Functions są w `netlify/functions`, a dane są przechowywane w Netlify Blobs.

## Konfiguracja OwnTracks

Po wdrożeniu wpisz w OwnTracks → Preferences → Connection → HTTP:

- Mode: HTTP
- URL: `https://TWOJA-DOMENA/.netlify/functions/owntracks`
- Device ID: np. `redfin`
- Tracker ID: `in`
- Username: wartość `OWNTRACKS_USER`
- Password: wartość `OWNTRACKS_PASSWORD`

TLS/HTTPS zapewnia adres Netlify. Nie instaluj certyfikatów klienta ani własnego CA.

## Otwieranie mapy

Otwórz adres strony i wpisz wartość `VIEWER_TOKEN`. Token jest przechowywany tylko w bieżącej karcie przeglądarki (sessionStorage).

## Ważne ograniczenia

- OwnTracks/Android może opóźniać raportowanie w tle przez oszczędzanie baterii i ograniczenia systemu.
- Pierwsza wersja zapisuje ostatnią pozycję na urządzenie, nie pełną historię tras.
- Wspólny token mapy nie jest docelowym modelem dla grupy znajomych. Przed szerszym użyciem dodamy osobne konta i uprawnienia.
- Mapa wymaga internetu; podkład pochodzi z OpenStreetMap i jest odpowiednio oznaczony.
- Nie traktuj tej wersji jako systemu ratunkowego ani narzędzia do monitorowania bez wiedzy i zgody uczestników.

## Lokalny rozwój

Wymaga Node.js 20+. Uruchom `npm install`, a następnie `npx netlify dev`.
