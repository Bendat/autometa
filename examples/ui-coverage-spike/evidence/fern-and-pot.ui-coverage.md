# UI coverage: fern-and-pot

Routes visited: 6/8 (75%). Controls exercised on visited routes: 16/27 (59.3%) (observed denominator); as the subject of a When or Then: 14/27 (51.9%).

| Route | State | Controls exercised | Scenarios |
|---|---|---|---|
| `/` | visited | 3/3 | 3 |
| `/plants` | visited | 5/7 | 5 |
| `/plants/:slug` | visited | 2/3 | 2 |
| `/basket` | visited | 1/3 | 1 |
| `/basket/confirm` | visited | 0/1 | 1 |
| `/account` | visited | 3/5 | 1 |
| `/help` | not-visited | 0/0 | 0 |
| `/help/returns` | not-visited | 0/0 | 0 |

| shared: navigation "Main" | - | 2/5 | - |

## Findings
- undeclared-route: `/offers` (A shopper looks at the spring offers)

## Not exercised
- `/plants`: checkbox "Low light"
- `/plants`: link "Barrel cactus"
- `/plants/:slug`: button "Set a watering reminder"
- `/basket`: button "Remove"
- `/basket`: link "Continue shopping"
- `/basket/confirm`: link "Back to the shop"
- `/account`: checkbox "Remember me"
- `/account`: link "Forgotten your password?"
- shared navigation "Main": link "Account"
- shared navigation "Main": link "Help"
- shared navigation "Main": link "Home"
