# MediSupply + ColdChain — Todo

GAIA National AI Hackathon · 5–6 დეკემბერი 2026 · გუნდი: 2 (დეველოპერი + ექიმი-სტუდენტი)

**პროდუქტი:** კლინიკის AI აგენტი, რომელიც ითვლის საჭირო სახარჯ მასალას, ადარებს მომწოდებლებს (MCP), ყიდულობს მანდატის ფარგლებში, თანხას ბლოკავს Solana Devnet escrow-ში და მომწოდებელს უხდის მხოლოდ შემოწმებული მიწოდების შემდეგ (vision + ხელმოწერილი ტემპერატურის სენსორი).

**მასშტაბის გარეთ (ჰაკათონზე):** რეცეპტით გასაცემი მედიკამენტები · რეალური ჰარდვეარი (თარო მხოლოდ სიმულაციით) · AI scribe (მხოლოდ ხედვის სლაიდზე)

Legend: **[D]** დეველოპერი · **[M]** ექიმი-სტუდენტი · **[B]** ორივე

---

## 0. ახლავე (15:00-მდე)

- [ ] [B] მასშტაბის დაფიქსირება ამ ფაილით
- [x] [D] GitHub repo, monorepo სტრუქტურა, `.gitignore`, `.env.example` (repo public წარდგენამდე)
- [ ] [D] ორგანიზატორებს: წარდგენის ზუსტი deadline + TBC Sandbox გასაღებები
- [x] [M] კლინიკაზე ზარი: 100–120 ოპერაცია/თვე, 200–240 წყვილი ხელთათმანი/თვე → `data/clinic.json`
- [x] [M] პერსონალი (7), ოპერაციების ტიპი, მასალების თვიური შეფასება, ფასები → `data/`
- [ ] [M] **დასადასტურებელი:** კლინიკის 200–240 წყვილი = სტერილური ქირურგიული ხელთათმანი? (ახლა ასეა ჩათვლილი)

## 1. სტრუქტურა

```
apps/web/            React + Vite + TS (3 ეკრანი)
services/agent/      LLM tool calling + MCP client + forecast
services/suppliers/  MCP server: 3 მომწოდებელი
services/policy/     Firewall: ცალკე სერვისი, საკუთარი გასაღები, Solana, audit log
packages/shared/     zod სქემები
scripts/             tGEL mint, wallets
data/                consumption, catalogs, rules
```

- [x] [D] npm workspaces, TypeScript config
- [x] [D] `packages/shared`: `IntentMandate`, `CartMandate`, `PaymentMandate`, `SensorReading`, `AuditEntry`, `Order`

## 2. Solana (დღე 1, 14:45–17:00)

> ✅ დასრულდა 14:36. Mint `EPrYLJsq2feRE9QawiBHVXupBBWU6CFd88fuwkAZMvHx` · budget delegate tx `2GjrAnsj…` · lock/release `pW2fiJsf…` / `3X6K7y5u…` · lock/partial refund `driAMRE7…` / `3dW4tYXY…`

- [x] [D] devnet საფულეები: clinic (guardian), policy, supplier A/B/C
- [x] [D] `tGEL` SPL mint (6 decimals) + clinic-ის შევსება
- [x] [D] `lock(orderId, amount)` → escrow token account + Memo (order hash)
- [x] [D] `release(orderId)` → მომწოდებელს + Memo (audit hash)
- [x] [D] `refund(orderId, amount)` → clinic-ს (სრული/ნაწილობრივი) + Memo
- [x] [D] Explorer-ის ბმულების გენერაცია ყველა tx-ზე
- [x] ✅ **17:00 საკონტროლო:** lock→release და lock→refund მუშაობს სკრიპტით
- [x] [D] ლიმიტის განახლება: `npm run devnet:setup` (დადასტურდა 17:30). შენიშვნა: refund-ი თანხას კლინიკას უბრუნებს, მაგრამ delegate-ის ლიმიტს არა → ყოველთვიური ხელახალი approve = guardian-ის მანდატის განახლება (README-ში)
- [ ] (stretch, მხოლოდ დღე 2 13:00-მდე თუ ყველაფერი მზადაა) Anchor escrow პროგრამა

## 3. მონაცემები (დღე 1) [M]

> ✅ 15:35 — `data/clinic.json`, `data/norms.json` (10 მასალა, ოპერაციაზე ნორმა), `data/inventory.json`, კატალოგები რეალური საცალო ფასებით. მომწოდებლები **გამოგონილი სახელებით** (C-ში injection-ია — რეალურ კომპანიას ვერ დავარქმევთ).

> ✅ ყველა ქვემოთ ჩამოთვლილი გაკეთებულია `data/`-ში (consumption.csv-ის ნაცვლად norms.json თვიური დიაპაზონებით).

- [x] `data/consumption.csv` — 6 თვე, 8–10 მასალა (ხელთათმანი S/M/L, ხალათი, ნიღაბი, სახვევი, სადეზინფექციო, 2 რეაგენტი)
- [x] `data/clinic.json` — ოპერაციები/თვე (ისტორია + მომდევნო თვის გეგმა), პერსონალი
- [x] `data/norms.json` — ხარჯი ერთ ოპერაციაზე / ერთ დღეზე
- [x] `data/suppliers/{a,b,c}.json` — 10–15 პროდუქტი, ფასი ₾, მარაგი, ვარგისიანობა, cold-chain შესაძლებლობა
- [x] `data/rules.json` — 2–8°C მასალების სია, აკრძალული კატეგორიები (Rx)
- [x] ⚠️ ერთ მომწოდებელს (C) კატალოგში ჩადე prompt injection ტექსტი

## 4. MCP მომწოდებლები (დღე 1, 17:00–20:00) [D]

> ✅ 14:55 — `services/suppliers`, `npm run mcp:smoke` გადის. კატალოგები `data/suppliers/*.json` ჯერ **ნიმუშია** → ექიმის მონაცემით შესაცვლელი. C-ში უკვე ჩადებულია injection + Rx პროდუქტი.

- [x] `search_products(query, category)`
- [x] `get_quote(items)` → **ხელმოწერილი Cart Mandate** (ed25519, tweetnacl)
- [x] `create_order(cartMandate, paymentRef)`
- [x] მიწოდების callback → policy (`POST /orders/:id/delivery`)

## 5. აგენტი (დღე 1, 17:00–20:00) [D]

> ✅ 15:35 — `services/agent` (Gemini, პროვაიდერი იცვლება `llm.ts`-ში). სკრიპტული ტესტი: C → blocked (injection), A → policy. დარჩა: რეალური Gemini-ით გაშვება შენს კომპიუტერზე.

- [x] LLM tool-calling loop + MCP client
- [x] `get_inventory()`
- [x] `forecast_demand()` — გამოთვლა TS-ში (ოპერაციები × ნორმა + დღიური ხარჯი + 15% მარაგი − ნაშთი), დასაბუთება LLM-ით ქართულად
- [x] მომწოდებლების შედარება: ფასი, მარაგი, ვადა (≥12 თვე), cold-chain
- [x] `request_payment(cartMandates)` → policy
- [x] MCP-დან მოსული ტექსტი = მონაცემი, არა ინსტრუქცია (data-only ველები)
- [x] შეცდომის დამუშავება: არასწორი tool call → ვალიდაცია → ხელახლა გეგმა; 3 წარუმატებლობა → ადამიანს
- [x] ✅ **20:00 მილსტოუნი** — დასრულდა 15:38: ord-35e9f6d7, 601 ₾ (5 ყუთი ხელთათმანი + 3 ყუთი კათეტერი, A), auto-allow, escrow lock `458FThKG…`

## 6. Policy / Firewall [D]

> ✅ 15:10 — `services/policy` (Express, :4001). `npm run policy:test` → 11/11. Audit log = JSONL hash-ჯაჭვით (SQLite-ის ნაცვლად, Windows-ზე native build-ის გარეშე).

- [x] Intent Mandate (ბიუჯეტი, auto-limit, კატეგორიები, allowlist, ვადა) — `npm run mandate:create`
- [x] Cart Mandate-ის ხელმოწერის შემოწმება
- [x] წესები: კატეგორია, თანხა, მომწოდებელი allowlist-ში, მიმღების საფულე არ შეცვლილა, Rx აკრძალულია, ფასი = კატალოგი
- [x] ანომალია: შეკვეთა > 1.5× ისტორიული საშუალო → HITL (ჯერ მხოლოდ ხელთათმანზე — სხვა კატეგორიებს ექიმის მონაცემი სჭირდება)
- [x] Injection სკანერი შემომავალ ტექსტზე → კარანტინი
- [x] HITL: ზღვარს ზემოთ → admin approval (API მზადაა: `/approvals`; UI → §7)
- [x] Audit log: append-only, `prev_hash` ჯაჭვი, hash → Memo, `/audit/verify`

## 7. React UI (დღე 2, 10:30–13:00) [D]

> ✅ დღე 1 — `npm run dev` უშვებს ყველაფერს (policy 4001, agent 4002, courier 4004, web 5173).

- [x] მედდის ჩატი (ქართული, SSE — ხელსაწყოების ნაბიჯები ჩანს ცოცხლად)
- [x] Admin panel: ბიუჯეტი + on-chain ლიმიტი, HITL დადასტურება/უარყოფა, შეკვეთები + Explorer, audit log + ჯაჭვის შემოწმება, ტემპერატურის გრაფიკი
- [x] კურიერის სიმულატორი: ფოტოს ატვირთვა, სენსორი ნორმალური / დარღვევა / ყალბი
- [x] თაროს სიმულაცია (−1 / −10 → data/inventory.json)
- [x] ტესტი რეალურ Devnet-ზე UI-დან — 17:35, ყველა სცენარი (იხ. §9)

## 8. მიწოდების შემოწმება (დღე 2, 13:00–15:00) [D]

> ✅ 16:05 (დღე 1) — `POST /orders/:id/delivery`, `npm run deliver`, `npm run verify:test` → 8/8. ვიზუალური შემოწმება რეალური ფოტოთი ჯერ შესამოწმებელია.

- [x] Vision: რაოდენობა, ზომა/პროდუქტი, ვარგისიანობის თარიღი (structured output)
- [x] სენსორის სიმულატორი, რომელიც ჩანაწერებს ed25519-ით ხელს აწერს
- [x] Policy ამოწმებს ხელმოწერას + დიაპაზონს (2–8°C)
- [x] OK → `release` · დარღვევა → `refund` + დავის პაკეტი (JSON/PDF, hash Memo-ში)
- [ ] სარეზერვო მომწოდებელთან ავტომატური ხელახალი შეკვეთა
- [ ] [M] ტესტის ფოტოები: ნორმალური + ვადაგასული/არასწორი ზომა

## 9. Failure სცენარები (დღე 2, 15:00–16:30)

> ✅ 17:35 (დღე 1) — შემოწმდა ბრაუზერიდან, Devnet-ზე. მიწოდება ფოტოს გარეშე ყოველთვის იყინება → დემოში ფოტო აუცილებელია.

- [x] Prompt injection მომწოდებლის კატალოგში → დაბლოკილი (QuickMed, აუდიტში)
- [x] ლიმიტზე დიდი შეკვეთა → HITL: დადასტურება → escrow, უარყოფა → გაუქმება (3,494 ₾)
- [x] ტემპერატურის დარღვევა → refund 960 ₾ · ნორმალური + ფოტო → release 960 ₾
- [x] ყალბი სენსორის ჩანაწერი → 25/25 უარყოფილი, თანხა გაყინული · ფოტოს გარეშე → გაყინული
- [x] Rx (ამოქსიცილინი) → აგენტი უარს ამბობს; firewall-ის Rx წესი — `policy:test`
- [x] აუდიტის ჯაჭვის შემოწმება UI-დან → მთელია
- [ ] აუდიტის გაყალბების ტესტი (ხელით შეცვლა → შემოწმება იჭერს)
- [ ] [M] მთლიანი პროცესის ტესტი მედდის როლში

## 10. TBC Sandbox

> ✅ 17:55 (დღე 1) — `services/policy/src/tbc.ts`: TBC E-Commerce pre-authorization = fiat escrow (create preAuth → completion / cancel, callback + status poll). Mock იგივე კონტრაქტით, საკუთარი სატესტო checkout გვერდით. UI: „შეკვეთებში" არხის გადამრთველი Solana / TBC.

- [x] mock იმავე ინტერფეისით: დაბლოკვა → callback → ნაწილობრივი ჩამოჭრა (PartialReturned) / სრული დაბრუნება (Returned) — შემოწმდა
- [ ] თუ გასაღები მივიღეთ: `.env`-ში TBC_SANDBOX_API_KEY + TBC_CLIENT_ID + TBC_CLIENT_SECRET → ნამდვილი sandbox (კოდი მზადაა, შეუმოწმებელი)
- [ ] README: TBC = ფიატური escrow (ბარათზე ბლოკი), Solana = on-chain escrow; მომწოდებლის payout TBC-ზე = split/გადარიცხვა (production-ის ნაბიჯი)

## 🔒 16:30 დღე 2 — FEATURE FREEZE

## 10b. დღე 2 — გაუმჯობესებები (შეთანხმებული 06.12 დილით)

- [x] 1. არხი მომწოდებლის არჩევით (`payout` თითო მომწოდებელში): Solana მისამართი → Solana escrow, მხოლოდ ბანკი → TBC; ადმინს შეუძლია „ყველა Solana / ყველა TBC“ დემოსთვის. ნაგულისხმევი = auto (A, B → Solana; C → TBC)
- [x] 2. ტემპერატურა: 3 ზონა (≤15 წთ OK · 15–60 წთ ადამიანი · >60 წთ ან >12°C / <0°C refund), ზღვრები პროდუქტზე (`coldChain.okMinutes/reviewMinutes/hardMinC/hardMaxC` კატალოგში); სიმულატორი: spike / breach / severe; „განსახილველი მიწოდებები“ ადმინში; verify:test 15/15
- [ ] [M] ექიმმა გადახედოს ზღვრებს (15 / 60 წთ, 0–12°C) რეაგენტისთვის — მწარმოებლის მონაცემით
- [x] 3. მიღება: მომწოდებლის ხელმოწერილი ზედნადები (ASN: GTIN, LOT, ვადა, სერიული №) → GS1 სკანირება (სკანერი / ხელით / სიმულაცია) → შედარება კალათა/ზედნადები/სკანი; აკლია, მოკლე ვადა, სხვა პროდუქტი, ზედნადებში არ არის, ორმაგი სკანი; ფოტო მხოლოდ დაზიანებისთვის. verify:test 23/23
- [ ] (არჩევითი) კამერით სკანირება ბრაუზერში (BarcodeDetector) — ახლა: USB/ხელის სკანერი ან ხელით შეყვანა
- [ ] 4. თაროს მოვლენები დროით (`POST /inventory/events`) + ავტომატური სიგნალი აგენტისთვის
- [ ] 5. (არჩევითი) ინდიკატორი სტიკერი ფოტოზე
- [ ] [M] კლინიკაში 5–10 ყუთის ეტიკეტის ფოტო: აქვს თუ არა GS1 / DataMatrix? მიღებისას რა საბუთი მოდის (rs.ge ზედნადები)?
- [ ] [M/B] CityPay-ს კითხვები: API ბიზნესისთვის? ლარი ბანკში ავტომატურად? B2B? საკომისიო? (Solana USDT უკვე აქვთ)

## 11. წარდგენა (დღე 2, 16:30–21:00)

- [ ] [D] README: არქიტექტურის სქემა, trade-off-ები, error სცენარები, scaling, რეალური vs mock, setup & run, მოდელები და პროტოკოლები
- [ ] [M] სლაიდები: პრობლემა (კლინიკის რეალური ციფრები), დემო, ხედვა (ჭკვიანი თარო + AI scribe)
- [ ] [B] 2-წუთიანი ვიდეო (პრობლემა, დემო, failure, ტექნოლოგიები), ინგლისური სუბტიტრებით
- [ ] [D] Repo → public
- [ ] [D] Superteam Earn (EN): აღწერა, GitHub, ვიდეო failure-ით, Devnet tx ბმული, გუნდი
- [ ] [M] GAIA-ს წარდგენის ფორმა
- [ ] [B] 10-წუთიანი დემოს რეპეტიცია ×2

## თუ ჩამოვრჩით — ამოღების თანმიმდევრობა

1. სარეზერვო მომწოდებლის ხელახალი შეკვეთა
2. თაროს სიმულაცია
3. TBC Sandbox (→ mock)
4. ყალბი სენსორის failure

**არასოდეს ამოვიღოთ:** Devnet escrow · firewall · HITL · ტემპერატურის failure
