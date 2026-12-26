# GPS — prywatne udostępnianie lokalizacji

Serwis do udostępniania bieżącej lokalizacji z telefonów znajomych na prywatnej mapie.

## Dołączanie telefonu — podstawowa metoda (PWA)

1. **Tylko administrator** otwiera mapę i wpisuje swój prywatny klucz dostępu `VIEWER_TOKEN`. To sekret administratora, a nie hasło, które trzeba rozdawać wszystkim użytkownikom.
2. Administrator w panelu „Dodaj telefon przez QR” tworzy jednorazowe zaproszenie.
3. Znajomy skanuje kod QR lub otwiera link, sam wybiera nazwę telefonu i naciska „Dołącz i udostępniaj lokalizację”. **Nie wpisuje żadnego tokenu ani hasła.**
4. Telefon prosi o zgodę na lokalizację i zaczyna wysyłać pozycję do mapy.

Zaproszenie jest jednorazowe i wygasa po 24 godzinach. Każdy telefon otrzymuje osobny losowy token. Administrator może w sekcji „Dodane telefony” dowolnie zmienić nazwę urządzenia albo je odłączyć. Odłączenie unieważnia jego indywidualny token i usuwa ostatnią pozycję tego telefonu.

## Wdrożenie w Netlify

- Build command: puste
- Publish directory: `public`
- Functions directory: `netlify/functions`

Wymagane zmienne środowiskowe:
- `VIEWER_TOKEN` — prywatny token administratora do mapy i zarządzania urządzeniami.
- `OWNTRACKS_USER` i `OWNTRACKS_PASSWORD` — dane logowania dla dotychczasowego odbiornika OwnTracks (opcjonalna metoda rozszerzona).

Po zmianie zmiennych lub kodu funkcji wykonaj deploy. Dane lokalizacji i uprawnienia urządzeń są przechowywane w Netlify Blobs.

## Ograniczenia i prywatność

- PWA wysyła lokalizację, gdy strona jest uruchomiona i ma dostęp do GPS. Android może ograniczyć aktualizacje po zablokowaniu ekranu lub zamknięciu przeglądarki; nie jest to niezawodne śledzenie w tle.
- Użytkownik może zatrzymać udostępnianie na swoim telefonie. Administrator może odłączyć urządzenie.
- Mapa pokazuje ostatnią odebraną pozycję, nie pełną historię trasy.
- Wszyscy użytkownicy widzący tę prywatną mapę widzą pozycje wszystkich dodanych urządzeń.
- Link zaproszenia należy przekazać wyłącznie właściwej osobie. Każdy, kto go otrzyma, może wykorzystać go jako pierwszy.
- Obecny endpoint OwnTracks zachowuje dotychczasowe wspólne dane logowania administratora. Nie należy przekazywać ich znajomym; podstawowym sposobem dodawania znajomych jest PWA i indywidualny token urządzenia.
- Serwis nie jest narzędziem ratunkowym ani do monitorowania kogokolwiek bez jego wiedzy i zgody.

## Lokalny rozwój

Wymaga Node.js 20+. Uruchom `npm install`, a następnie `npx netlify dev`.
