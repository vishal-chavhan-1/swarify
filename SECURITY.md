# Security policy

## Scope

This repository is a static frontend with no backend, no accounts and
no secrets. Security issues in scope are things like XSS through track
metadata or imported library XML, unsafe handling of backend responses,
or anything that could leak a user's locally stored library.

Out of scope: the security of a backend you connect yourself, and of
the catalogue or CDN it talks to.

## Reporting

Please do not open a public issue for a security problem. Use GitHub's
private vulnerability reporting for this repository
(**Security → Report a vulnerability**) if it is enabled, and include:

- what you found and where (file / view),
- steps or a proof of concept to reproduce it,
- the impact you think it has.

You should get an acknowledgement within a few days. Fixes land as a
normal commit once a report is confirmed; credit is given in the commit
message unless you ask otherwise.

## For people deploying Swarify

- Never put API keys or secrets in `public/` — it is all served to
  visitors. Keep them on your backend.
- Validate and rate-limit on your backend; the frontend sends plain
  GET requests and cannot be trusted.
- Serve over HTTPS so library data and streams are not tampered with
  in transit.
