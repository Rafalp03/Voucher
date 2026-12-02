# Specyfikacja REST API – VoucherShop

Dokument opisuje endpointy backendu i jest kontraktem między frontendem (`frontend/`)
a backendem (`app/`). Implementacja jest w `app/routers/`, a interaktywna dokumentacja (Swagger)
jest pod `http://localhost:8000/docs`. Frontend łączy się z API, gdy `USE_MOCK = false`
(zob. `frontend/js/config.js`). Zmieniając API, aktualizuj ten plik w tym samym Pull Requeście.

## Konwencje

- Adres bazowy: `{API_BASE_URL}`, lokalnie `http://localhost:8000/api/v1`.
- Format danych: JSON (`Content-Type: application/json; charset=utf-8`).
- Kwoty w złotych jako liczby (`150` = 150,00 zł). Daty w ISO 8601 (UTC).
- Uwierzytelnianie: nagłówek `Authorization: Bearer <token>` (JWT) dla endpointów oznaczonych 🔒.
  Endpointy administratora (🛡️, sekcja 6) wymagają tokenu konta z rolą `admin`.
  Endpointy wewnętrzne (🔑, sekcja 5) wymagają w tym samym nagłówku **tokenu usługi**.
- Błędy mają jednolitą postać:

```json
{ "message": "Nieprawidłowy e-mail lub hasło.", "code": "INVALID_CREDENTIALS" }
```

| Kod | Znaczenie |
|---|---|
| 200 / 201 | Sukces / utworzono zasób |
| 204 | Sukces bez treści |
| 400 / 422 | Błędne lub niekompletne dane. Dla 422 z walidacji `code` to `VALIDATION_ERROR`, a pole `errors` zawiera szczegóły |
| 401 | Brak lub nieważny token |
| 403 | Token poprawny, ale bez uprawnień (np. klient na endpoincie administratora lub wewnętrznym) |
| 404 | Nie znaleziono zasobu |
| 409 | Konflikt (np. e-mail zajęty, voucher już wykorzystany) |

Endpointy są podzielone na trzy grupy:

| Grupa | Autoryzacja | Endpointy |
|---|---|---|
| **ZP**: zewnętrzne bez tokenu | brak | katalog, rejestracja, logowanie, koszyk, składanie zamówienia (także gość), weryfikacja kodu z QR |
| **ZT**: zewnętrzne z tokenem | token użytkownika (🔒) | wylogowanie, profil, zmiana hasła, historia zamówień; administrator (🛡️): panel administracyjny |
| **W**: wewnętrzne | token usługi (🔑) | weryfikacja i realizacja kodów voucherów przez Grupy A, B, C |

---

## 1. Vouchery

### `GET /vouchers`
Lista wszystkich aktywnych voucherów z progami cenowymi.
Opcjonalne parametry zapytania: `category`, `minPrice`, `maxPrice`.

**Odpowiedź 200**
```json
[
  {
    "id": "spa",
    "name": "Dzień w SPA",
    "category": "Relaks",
    "description": "Masaż, sauna i chwila wytchnienia w wybranym salonie SPA.",
    "image": "img/spa.jpg",
    "emoji": "💆",
    "gradient": "#ffafbd,#ffc3a0",
    "tiers": [
      { "value": 150, "description": "Masaż relaksacyjny całego ciała (60 min) z aromaterapią." },
      { "value": 250, "description": "Masaż gorącymi kamieniami (90 min) + 2 godziny w strefie saun i jacuzzi." }
    ]
  }
]
```

### `GET /vouchers/:id`
Szczegóły jednego vouchera (struktura jak element listy powyżej).
**404**, gdy voucher nie istnieje.

---

## 2. Uwierzytelnianie

### `POST /auth/register`
**Żądanie**
```json
{ "name": "Anna", "email": "anna@example.com", "password": "haslo1234" }
```
**Odpowiedź 201**
```json
{ "token": "eyJhbGciOiJIUzI1NiIs...", "user": { "id": 12, "name": "Anna", "email": "anna@example.com", "role": "customer", "mustChangePassword": false } }
```
Błędy: **422** (walidacja), **409** (e-mail zajęty). Hasło hashowane po stronie serwera (bcrypt / Argon2).

### `POST /auth/login`
**Żądanie**
```json
{ "email": "anna@example.com", "password": "haslo1234" }
```
**Odpowiedź 200** – jak w rejestracji. **401** przy błędnych danych.

### `POST /auth/logout` 🔒
Unieważnia token (kolejne żądania z nim dostaną 401). **Odpowiedź 204.**

### `GET /users/me` 🔒
**Odpowiedź 200**
```json
{ "id": 12, "name": "Anna", "email": "anna@example.com", "role": "customer", "mustChangePassword": false, "createdAt": "2026-11-04T17:20:00Z" }
```
`role`: `customer` (klient) albo `admin` (administrator, sekcja 6); frontend pokazuje wtedy link „Panel admina”.
`mustChangePassword`: `true` po resecie hasła przez administratora; frontend przekierowuje wtedy na
`#/zmiana-hasla` i nie pozwala przejść dalej, dopóki użytkownik nie ustawi własnego hasła.

### `POST /auth/change-password` 🔒
Zmiana hasła, także wymuszona po resecie przez administratora (wtedy `currentPassword` to hasło tymczasowe).
```json
{ "currentPassword": "Tymczas123", "newPassword": "NoweHaslo1" }
```
**Odpowiedź 200**: profil jak w `GET /users/me`, z `"mustChangePassword": false`. Bieżąca sesja działa dalej.
Błędy: **422** `INVALID_PASSWORD` (złe obecne hasło), `SAME_PASSWORD` (nowe = obecne),
`VALIDATION_ERROR` (nowe hasło za słabe: min. 8 znaków, litera i cyfra), **401** bez logowania.

---

## 3. Koszyk

Koszyk jest przypisany do przeglądarki przez nagłówek `X-Cart-Id`: losowy UUID, który
`apiClient.js` tworzy przy pierwszym żądaniu, zapisuje w `localStorage` (`voucherCartId`)
i dołącza do każdego żądania. Działa tak samo dla gościa i zalogowanego użytkownika.
Bez nagłówka `GET /cart` zwraca `[]`, a operacje zmieniające koszyk – **400** (`CART_ID_REQUIRED`).
W trybie mock koszyk przechowywany jest w `localStorage`.

Ilość jednej pozycji jest ograniczona do 20. Dodanie nieistniejącego vouchera lub progu cenowego
zwraca **422** (`TIER_NOT_FOUND`).

### `GET /cart`
**Odpowiedź 200**
```json
[ { "voucherId": "spa", "value": 400, "qty": 1 } ]
```

### `POST /cart/items`
Dodaje pozycję lub zwiększa ilość, jeśli para (`voucherId`, `value`) już istnieje.
```json
{ "voucherId": "spa", "value": 400, "qty": 2 }
```
**Odpowiedź 200** – aktualna zawartość koszyka.

### `PUT /cart/items/:index`
```json
{ "qty": 3 }
```
`qty < 1` usuwa pozycję. **Odpowiedź 200** – zawartość koszyka.

### `DELETE /cart/items/:index` · `DELETE /cart`
Usuwa pozycję / czyści koszyk. **Odpowiedź 200** – zawartość koszyka (lub `[]`).

---

## 4. Zamówienia

### `POST /orders`
Składa zamówienie. Ceny i suma są **liczone po stronie serwera** na podstawie katalogu.
Jeśli żądanie ma ważny token, zamówienie trafia do historii użytkownika; bez tokenu (lub z nieważnym)
powstaje zamówienie gościa. Płatność jest symulowana, więc status to od razu `paid`.
Statusy zamówienia: `pending` (nieopłacone), `paid`, `completed` (wszystkie kody wykorzystane,
ustawiane automatycznie), `cancelled`, `refunded`. Status zmienia administrator (sekcja 6).
Każda kupiona sztuka dostaje własny, aktywny **kod vouchera** (pozycja z `qty: 2` ma 2 kody),
ważny 365 dni od zamówienia. Kod klient podaje partnerowi przy realizacji (sekcja 5).
Dane karty / kod BLIK nie są przesyłane do API – obsługuje je zewnętrzny operator płatności.

**Żądanie**
```json
{
  "customerName": "Anna Nowak",
  "email": "anna@example.com",
  "paymentMethod": "blik",
  "items": [ { "voucherId": "spa", "value": 400, "qty": 1 } ]
}
```
**Odpowiedź 201**
```json
{
  "id": "VS-MH3K2J1A",
  "customerName": "Anna Nowak",
  "email": "anna@example.com",
  "paymentMethod": "blik",
  "status": "paid",
  "items": [
    {
      "voucherId": "spa", "name": "Dzień w SPA", "value": 400, "qty": 1,
      "codes": [ { "code": "K7QM-2XPA-9HTD", "status": "active", "usedAt": null, "expiresAt": "2027-11-04T17:30:00Z" } ]
    }
  ],
  "total": 400,
  "createdAt": "2026-11-04T17:30:00Z",
  "updatedAt": null,
  "validUntil": "2027-11-04T17:30:00Z"
}
```

### `GET /orders` 🔒
Historia zamówień zalogowanego użytkownika (najnowsze pierwsze) – tablica obiektów jak wyżej.

### `GET /orders/:id`
Szczegóły zamówienia. Dostęp: właściciel konta (🔒) lub – dla zamówienia złożonego jako gość –
każdy, kto zna jego identyfikator. W pozostałych przypadkach **404**.
Frontend zapamiętuje identyfikator ostatniego zamówienia (`voucherLastOrderId`), żeby pokazać ekran sukcesu.
Pole `codes[].status` pokazuje aktualny stan kodu (tabela statusów w sekcji 5), np. `used` po realizacji.
`validUntil` to data ważności voucherów, a `updatedAt` czas ostatniej zmiany statusu zamówienia.
Frontend koduje w QR adres strony weryfikacji `<frontend>/#/weryfikuj/<kod>` (endpoint poniżej).
Zamówienia złożone przed wprowadzeniem kodów mają `codes: []` i `validUntil: null`.

### `GET /voucher-codes/:code`
Publiczna weryfikacja kodu, bez logowania (strona otwierana po zeskanowaniu QR z biletu).
Zwraca tylko dane potrzebne przy realizacji; nazwisko kupującego jest skrócone do inicjału.
Kody mają 60 bitów losowości, więc nie da się ich odgadnąć mimo braku logowania.

**Odpowiedź 200**
```json
{
  "code": "K7QM-2XPA-9HTD",
  "voucherId": "spa",
  "voucherName": "Dzień w SPA",
  "value": 400,
  "status": "active",
  "usedAt": null,
  "validUntil": "2027-11-04T17:30:00Z",
  "buyerName": "Anna N."
}
```
**404** `VOUCHER_NOT_FOUND`, gdy kod nie istnieje lub ma zły format.

---

## 5. Endpointy wewnętrzne (Grupy A, B, C) 🔑

Systemy partnerów sprawdzają kod vouchera podany przez klienta i oznaczają go jako wykorzystany.
Wywołuje je serwer partnera, nie przeglądarka (brak CORS).

**Token usługi.** Każda grupa dostaje własny token, który wysyła w nagłówku
`Authorization: Bearer <token usługi>`. Tokeny ustawia zmienna `SERVICE_TOKENS` w `.env`
(`nazwa:token,nazwa:token`, każdy token min. 32 znaki); nazwa usługi trafia do pola `usedBy`.

| Sytuacja | Odpowiedź |
|---|---|
| brak nagłówka `Authorization` | **401** `UNAUTHORIZED` |
| nieznany token | **401** `INVALID_TOKEN` |
| ważny token klienta sklepu (JWT) zamiast tokenu usługi | **403** `FORBIDDEN` |

**Kod vouchera** ma postać `XXXX-XXXX-XXXX` (wielkie litery i cyfry 2–9, bez 0/O i 1/I).
Wielkość liter, spacje i myślniki w ścieżce nie mają znaczenia: `k7qm2xpa9htd` = `K7QM-2XPA-9HTD`.

**Statusy kodu** (te same we wszystkich endpointach; sprawdzane w tej kolejności)

| Status | Znaczenie | Można zrealizować |
|---|---|---|
| `cancelled` | zamówienie anulowane lub zwrócone (`cancelled`, `refunded`) albo kod anulowany | nie |
| `used` | wykorzystany | nie |
| `created` | zamówienie jeszcze nieopłacone (`pending`) | nie |
| `expired` | po dacie `expiresAt` | nie |
| `active` | ważny | **tak** |

W bazie zapisywane są tylko `active`, `used` i `cancelled`; pozostałe statusy API wylicza ze statusu
zamówienia i daty ważności. Dzięki temu anulowanie zamówienia unieważnia jego kody, a przywrócenie
statusu `paid` przywraca je (wykorzystane kody pozostają wykorzystane).

### `GET /internal/vouchers/:code` 🔑
Weryfikacja kodu: czego dotyczy, jaką ma wartość i czy można go teraz zrealizować (`valid`).

**Odpowiedź 200**
```json
{
  "code": "K7QM-2XPA-9HTD",
  "valid": true,
  "status": "active",
  "voucherId": "spa",
  "voucherName": "Dzień w SPA",
  "value": 400,
  "expiresAt": "2027-11-04T17:30:00Z",
  "usedAt": null,
  "usedBy": null
}
```
**404** `VOUCHER_NOT_FOUND`, gdy kod nie istnieje lub ma zły format.

### `POST /internal/vouchers/:code/redeem` 🔑
Realizacja vouchera (`active` → `used`). Voucher realizuje się jednorazowo, za całą wartość.
Gdy wykorzystane są wszystkie kody zamówienia, zamówienie dostaje status `completed`.
Bez treści żądania. Dwie równoczesne realizacje tego samego kodu: jedna się uda, druga dostanie 409.

**Odpowiedź 200**: jak w weryfikacji, z `"valid": false`, `"status": "used"`,
wypełnionymi `usedAt` i `usedBy` (np. `"grupa-a"`).

| Błąd | Kiedy |
|---|---|
| **404** `VOUCHER_NOT_FOUND` | kod nie istnieje |
| **409** `VOUCHER_ALREADY_USED` | kod już wykorzystany |
| **409** `VOUCHER_EXPIRED` | kod stracił ważność |
| **409** `VOUCHER_CANCELLED` | kod anulowany albo zamówienie anulowane lub zwrócone |
| **409** `VOUCHER_NOT_ACTIVE` | zamówienie nieopłacone (status `created`) |

Przykład (lokalnie, token z `.env.example`):
```bash
curl -X POST http://localhost:8000/api/v1/internal/vouchers/K7QM-2XPA-9HTD/redeem \
  -H "Authorization: Bearer lokalny-token-grupy-a-0000000000000000"
```

---

## 6. Panel administratora 🛡️

Endpointy dla kont z rolą `admin`. Token jak przy zwykłym logowaniu (`POST /auth/login`).
Bez tokenu: **401** `UNAUTHORIZED`; zalogowany klient bez roli administratora: **403** `FORBIDDEN`.
Rola jest sprawdzana przy każdym żądaniu, więc jej odebranie działa od razu.
Zmiany wprowadzane przez administratora trafiają do dziennika `admin_audit_log` (kto, co, kiedy; bez haseł).

Rolę nadaje się w kontenerze API (konto musi być wcześniej zarejestrowane w sklepie):
```bash
docker compose exec api python -m app.manage set-role anna@example.com admin
docker compose exec api python -m app.manage list-admins
```

### `GET /admin/vouchers` 🛡️
Wszystkie vouchery, **także ukryte**, w kolejności katalogu. Element listy to obiekt jak
w `GET /vouchers` z dodatkowymi polami `isActive`, `sortOrder` i `createdAt`.

### `GET /admin/vouchers/:id` 🛡️
Jeden voucher (także ukryty). **404** `VOUCHER_NOT_FOUND`.

### `POST /admin/vouchers` 🛡️
Dodaje voucher do oferty.
```json
{
  "id": "lot-balonem",
  "name": "Lot balonem",
  "category": "Przygoda",
  "description": "Godzinny lot balonem nad Mazurami.",
  "image": "img/balon.jpg",
  "emoji": "🎈",
  "gradient": "#a1c4fd,#c2e9fb",
  "isActive": true,
  "sortOrder": 5,
  "tiers": [
    { "value": 500, "description": "Lot dla jednej osoby." },
    { "value": 900, "description": "Lot dla dwojga z szampanem." }
  ]
}
```
**Odpowiedź 201**: voucher jak w `GET /admin/vouchers/:id`. **409** `VOUCHER_EXISTS`, gdy `id` jest zajęte.

| Pole | Zasady |
|---|---|
| `id` | małe litery, cyfry i pojedyncze myślniki, max 50 znaków (np. `lot-balonem`); nie da się go później zmienić |
| `name`, `category`, `description` | wymagane, max 150 / 50 / 5000 znaków |
| `image` | opcjonalne: ścieżka względna (`img/balon.jpg`) albo adres `https://...` |
| `emoji` | opcjonalne, max 16 znaków |
| `gradient` | opcjonalne: dwa kolory szesnastkowo, np. `#ffafbd,#ffc3a0` |
| `isActive` | domyślnie `true`; `false` ukrywa voucher w sklepie (nie da się go kupić) |
| `sortOrder` | domyślnie `0`; katalog sortuje rosnąco |
| `tiers` | 1–20 progów, wartości > 0 i bez powtórzeń; zwracane rosnąco |

Pusty napis w `image`, `emoji` lub `gradient` oznacza brak wartości (`null`).
Ograniczenia tych trzech pól wynikają z bezpieczeństwa: trafiają one do HTML-a strony sklepu.

### `PUT /admin/vouchers/:id` 🛡️
Zmienia voucher: treść jak w `POST`, bez `id` (zmieniane są wszystkie pola). **Odpowiedź 200.**
Ukrycie vouchera: `"isActive": false`.

Progi cenowe są dopasowywane po wartości:
- próg o tej samej wartości zostaje (zmienia się tylko opis), więc pozycje koszyków z nim nie znikają,
- próg nieobecny w żądaniu jest usuwany razem z pozycjami koszyków, które go wskazują,
- historia zamówień się nie zmienia, bo zamówienie przechowuje kopię nazwy i ceny.

### `DELETE /admin/vouchers/:id` 🛡️
Usuwa voucher, którego nikt jeszcze nie kupił. **Odpowiedź 204.**
Voucher z zamówieniami zwraca **409** `VOUCHER_HAS_ORDERS`; taki voucher trzeba ukryć (`PUT` z `"isActive": false`).

Zarządzanie ofertą jest na razie dostępne tylko przez API (Swagger); panel we frontendzie obsługuje
zamówienia, użytkowników i kody.

### `GET /admin/users` 🛡️
Wszystkie konta (najnowsze pierwsze) z liczbą zamówień i sumą opłaconych zamówień (`paid` + `completed`).
```json
[
  { "id": 12, "name": "Anna Nowak", "email": "anna@example.com", "role": "customer", "mustChangePassword": false,
    "createdAt": "2026-10-12T15:20:00Z", "orderCount": 2, "totalSpent": 600 }
]
```

### `POST /admin/users/:idLubEmail/reset-password` 🛡️
Reset hasła. W ścieżce identyfikator liczbowy albo e-mail konta (frontend przekazuje e-mail).
Bez `password` serwer generuje losowe hasło tymczasowe (12 znaków).
```json
{ "password": "Opcjonalne1" }
```
**Odpowiedź 200**: hasło jest zwracane **jednorazowo**, w bazie zapisywany jest tylko skrót.
```json
{ "email": "anna@example.com", "temporaryPassword": "sAfbuvkN52x3", "mustChangePassword": true }
```
Skutki: `mustChangePassword: true` (wymuszona zmiana przy logowaniu) i wylogowanie użytkownika
ze wszystkich urządzeń (wcześniejsze tokeny dostają 401).
Błędy: **404** `USER_NOT_FOUND`, **422** `CANNOT_RESET_OWN_PASSWORD` (własne hasło zmienia się
przez `POST /auth/change-password`), **422** `VALIDATION_ERROR` (podane hasło za słabe).

### `GET /admin/orders` 🛡️
Wszystkie zamówienia wszystkich użytkowników (najnowsze pierwsze), jak w `GET /orders/:id`
z dodatkowym polem `userEmail` (e-mail konta; `null` przy zakupie jako gość).
Filtrowanie i sortowanie wykonuje panel w przeglądarce.

### `PATCH /admin/orders/:id` 🛡️
Zmiana statusu zamówienia.
```json
{ "status": "completed" }
```
Dozwolone: `pending`, `paid`, `completed`, `cancelled`, `refunded`. **Odpowiedź 200**: zamówienie
jak w `GET /admin/orders` (z nowym `updatedAt`). Anulowanie lub zwrot unieważnia kody zamówienia.
Błędy: **404** `ORDER_NOT_FOUND`, **422** (nieznany status).

### `POST /admin/voucher-codes/:code/redeem` 🛡️
Oznacza kod jako wykorzystany (np. ze strony weryfikacji po zeskanowaniu QR). Działa jak realizacja
przez endpoint wewnętrzny, a w `usedBy` zapisuje `admin:<e-mail administratora>`.
**Odpowiedź 200**
```json
{ "code": "K7QM-2XPA-9HTD", "status": "used", "usedAt": "2026-11-26T18:12:00Z", "orderId": "VS-7K2M9QX4PA" }
```
Błędy jak w `POST /internal/vouchers/:code/redeem` (404, 409).

---

## Mapowanie na kod frontendu

| Serwis (`frontend/js/api/`) | Metoda | Endpoint |
|---|---|---|
| `vouchersService` | `getAll()` | `GET /vouchers` |
| | `getById(id)` | `GET /vouchers/:id` |
| `authService` | `register(data)` | `POST /auth/register` |
| | `login(data)` | `POST /auth/login` |
| | `logout()` | `POST /auth/logout` |
| | `current()` | `GET /users/me` |
| | `changePassword(data)` | `POST /auth/change-password` |
| `cartService` | `get()` / `add()` / `setQty()` / `remove()` / `clear()` | `/cart`, `/cart/items[/:index]` |
| `ordersService` | `create(payload)` | `POST /orders` |
| | `listMine()` | `GET /orders` |
| | `getById(id)` | `GET /orders/:id` |
| | `verifyCode(code)` | `GET /voucher-codes/:code` |
| `adminService` | `listUsers()` | `GET /admin/users` |
| | `resetPassword(email, body)` | `POST /admin/users/:email/reset-password` |
| | `listOrders()` | `GET /admin/orders` |
| | `updateOrderStatus(id, status)` | `PATCH /admin/orders/:id` |
| | `redeemCode(code)` | `POST /admin/voucher-codes/:code/redeem` |
