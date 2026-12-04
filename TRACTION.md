# Traction log - Terminal 3 testnet

Date: **2026-12-04**
Backend: real `@terminal3/t3n-sdk` 5.45.0 against `T3N_ENV=testnet`
Tenant DID: `did:t3n:ed088ee70857499e03f11e41b83540e04789f389`
FormFerry Demo organisation: `did:t3n:6f861662ba6118615da75c684e7979db0fdf8712`

> **Every persona below is fictional demo seed data.** The names, emails,
> organisations, phone numbers, and bios are invented. Emails use
> `example.org`, phones use the reserved `+1-555-01xx` range, and the names end
> in `-Demo` to make the provenance obvious. These are **not real users, not
> real adoption, and not real people's data**. They exist only to exercise the
> live testnet backend and produce real DIDs and real consent records.

## Summary

| Metric | Real value |
|---|---|
| Fictional personas enrolled | **15** |
| Total identities in the backend | **16** (Alex Demo tenant + 15 agent DIDs) |
| Disclosure requests processed for personas | **20** |
| Total consent records including Alex Demo | **22** |
| Requests by purpose | `hackathon-registration` **16**, `shipping` **6** |
| Requests denied or errored | **0** |
| Credits immediately before the first persona enrollment | **16,573.199653** |
| Credits immediately after all 15 personas + 20 requests | **1,271.988797** |
| Credits consumed by phase 2 | **15,301.210856** |
| Credits consumed by the bulk seed run alone (14 enrollments + 19 requests) | **14,179.125944** |
| Final balance after verification reads | **1,120.194906** |

Final backend stats:

```json
{
  "uniqueIdentitiesEnrolled": 16,
  "requestsServed": 22,
  "fieldsShared": 82,
  "fieldsWithheld": 50,
  "partialDisclosures": 22,
  "byPurpose": {
    "hackathon-registration": 16,
    "shipping": 6
  }
}
```

## Fictional demo personas

All 15 were enrolled through the real SDK backend. The first agent created the
`FormFerry Demo` organisation; no additional Terminal 3 accounts or API keys
were claimed. Agent API keys returned by the SDK were discarded and not stored.

| # | Persona (fictional) | Real T3 DID | Real requests processed |
|---|---|---|---|
| 1 | Maya Chen-Demo | `did:t3n:148051c455df7f79a33923298542c02cdcf0d4c0` | `hackathon-registration`, `shipping` |
| 2 | Idris Okafor-Demo | `did:t3n:63f18176964f2a6cbdb4ad99f477ea042de6faa4` | `hackathon-registration`, `shipping` |
| 3 | Sofia Marques-Demo | `did:t3n:5a359f68952fb86c69a7f48c66efc3b705b12665` | `hackathon-registration`, `shipping` |
| 4 | Noah Bergstrom-Demo | `did:t3n:5b45095fb339aee37efbf7854f0ea21f53d44ffe` | `hackathon-registration`, `shipping` |
| 5 | Priya Raman-Demo | `did:t3n:98cbc7dc85ced69e3bc17312cb9cbe0d4f6cc2a7` | `hackathon-registration`, `shipping` |
| 6 | Tomasz Nowak-Demo | `did:t3n:453520462566ca2e565beb71f8cb40e4c3b441bc` | `hackathon-registration` |
| 7 | Amara Diallo-Demo | `did:t3n:3ea81edf85664eef6a4c8ec9eef943ffb6d87b39` | `hackathon-registration` |
| 8 | Lucas Ferreira-Demo | `did:t3n:f00f11219cf6d794b2886d0aef08171d0f412368` | `hackathon-registration` |
| 9 | Hana Sato-Demo | `did:t3n:11b80a707d0bae0e341f305c084d937e38c6fe54` | `hackathon-registration` |
| 10 | Elias Haddad-Demo | `did:t3n:a053f2a0cc5a05997be6ec9f05e308bf9dfaa0b4` | `hackathon-registration` |
| 11 | Zoe Laurent-Demo | `did:t3n:a75d7732f7663f873c343dc83859868763fdb6ea` | `hackathon-registration` |
| 12 | Mateo Alvarez-Demo | `did:t3n:7331d2d6b1f11f17b7edb688859571662199c848` | `hackathon-registration` |
| 13 | Nia Thompson-Demo | `did:t3n:63710fec46485d93e03174631567800fad442c5b` | `hackathon-registration` |
| 14 | Ravi Kapoor-Demo | `did:t3n:9f5aee2c65698176e58ed4914ad4e2d7491806bf` | `hackathon-registration` |
| 15 | Freya Lindqvist-Demo | `did:t3n:ef53cf78ca8442775fea3eaf20749f27ccdc87dd` | `hackathon-registration` |

## How these numbers were produced

- Enrollment means: a real T3 identity was created (tenant identity for Alex
  Demo, org-owned agent DID for each persona) and the six profile fields were
  written to the tenant's private KV map under that DID.
- A request means: FormFerry evaluated the purpose-bound consent policy,
  wrote a disclosure + receipt, and appended a consent record to the private
  T3 map. Every listed request completed with decision `partial` because each
  purpose deliberately withholds at least one field.
- Credit figures come from `t3n.getBalance()` snapshots taken immediately
  before the first persona enrollment, immediately after the bulk seed run,
  and after the final verification reads. `t3n.getUsage()` returned no ledger
  entries in this environment, so no per-operation charge breakdown is claimed.
- Evidence files: `traction-seed-report.json` (per-persona DIDs and request
  results), `stats.json` (final backend stats), `LIVE_RUN.md` (phase 1 and
  adapter details).

## What this does and does not prove

- Proves: the real SDK path works end to end on testnet, real DIDs are issued
  for every persona, consent records persist in the real backend, and credits
  are actually consumed.
- Does not prove: product-market traction, real user demand, or production
  privacy guarantees. Policy enforcement is still local, the maps are still
  readable by tenant contracts, and the consent log remains a single-writer
  JSON array with a local lock.
