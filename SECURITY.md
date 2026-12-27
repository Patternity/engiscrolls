# Security

Use [private vulnerability reporting](https://github.com/Patternity/engiscrolls/security/advisories/new) for exploitable flaws, malicious content and sensitive evidence. Use public issues for ordinary defects.

Scrolls are hostile data. The platform never executes them. The trust model is as follows.

**Certification.** The issuer signs only what trusted CI verified for the exact commit:
- the requester's owner or administrator role, checked again before any write. The request names the exact commit, which must be on the default branch. An OpenPGP signature of the requester is optional; when it verifies, the certificate records it (policy `automated-v1`), otherwise the certificate carries no signer (policy `automated-v2`);
- the Git tree, with no symlinks or submodules;
- one source archive whose blobs match the tree;
- package validation;
- static screening, in which credential collection and instruction override are blocking.

The signing job has no write credential. The delivery job holds a GitHub App token for one repository, which can open one pull request. Requests and replies in the intake Issue are short-lived.

**Verification.** The site and the agent client accept a certificate only:
- under an issuer key delegated by the pinned offline root for Automated Validation and format 2;
- with a fresh, monotonic trust snapshot;
- with no revocation or suspension in force.

Every file is checked against the signed inventory before it is shown or installed. Automated Validation does not establish correctness, safety or authorship. Review the requirements and instructions before authorizing an agent.

Details: [architecture](docs/v31/ARCHITECTURE.md), [policy and moderation](docs/v31/POLICY.md).
