# Governance

Patternity maintains the EngiScrolls software, the specification, the certification policy and the trust root. It does not approve individual scrolls.

## Certification

Certification is automated: trusted CI applies the published [policy](docs/v31/POLICY.md) to a signed commit requested by the repository owner or an administrator. The decision is the same for every author and audience. A certificate states Automated Validation only. Changes to the policy, the trust snapshot format, signing keys or the GitHub App permissions are platform changes. They go through a reviewed pull request.

## Keys

| Key | Holder | Role |
| --- | --- | --- |
| Root | Offline, Patternity owner | Signs the delegation that pins the snapshot key and the set of issuer keys |
| Snapshot | Trust repository CI | Signs the daily trust snapshot and moderation changes |
| Automated issuer | Intake CI | Signs Certificate 2 for Automated Validation only |

Rotation and incident handling are described in [operations](docs/v31/OPERATIONS.md).

## Moderation by exception

Moderators are listed by numeric GitHub ID in the trust repository. They act only on reports:
- reject a pending request;
- revoke a certificate or revision, permanently;
- suspend a repository or package for issuance or display;
- lift a suspension.

Every action is published in the signed trust snapshot and visible in the trust repository history. Appeals are public issues in that repository.

## Ownership

Authors keep ownership of their repositories and choose their licenses. A certificate lives only in the author's repository. Removing it, or the repository, removes the scroll from the catalog.
