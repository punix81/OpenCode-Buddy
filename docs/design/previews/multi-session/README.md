# Multi-session previews

Native 240 x 240 renders from `tools/ui-preview` for the seventh SESSIONS dashboard and the Buddy session indicator. All cells are the mock fixture: the footer shows MOCK.

| Sheet | Cases |
| --- | --- |
| `list.png` | no session, one, two, three, five (window of four), ten |
| `focus.png` | AUTO, MANUAL, permission override, question override |
| `edge.png` | detached session, 20-character model, 2^32 tokens, unknown data |
| `languages.png` | EN, FR, DE |
| `quiet.png` | QUIET on AUTO and MANUAL |
| `buddy.png` | Buddy indicator in AUTO and MANUAL |

Regenerate with `python3 preview.py --sheets` from `tools/ui-preview`. The six historical sheets are regenerated in place and stay pixel-identical because the session fixture is only filled when explicitly requested.
