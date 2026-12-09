# Canonical ServiceV8 workforce portraits

Copied from the canonical ServiceV8 portrait bundle (`portraits-canonical`,
update 2026-11-19) on 2026-11-19. Its originals are Dominion main's
`packages/console/public/avatars`, pixel-identical to StudioV8's and Runtime's
where they overlap. Same file name means same image in every ServiceV8 app.

SupportV8 resolves every portrait with `src/lib/portraits.ts` (a port of the
canonical resolver; it passes `test/fixtures/portrait-test-vectors.json`) and
shows the small WebP copies:

- `beaver-<key>-<size>.webp` for the 15 keys with artwork (arthur, barnaby,
  cornelius, default, dexter, eleanor, gideon, intern, manager, maxwell, oliver,
  penelope, sophia, theodore, vivian) at the CSS sizes SupportV8 renders, 28 32 40 48 112, and their
  2x files 56 64 80 96 224. Slots of 20/24/36/96px use the next size up.
- Names without artwork in SupportV8 (caleb, chloe, clara, dominic, octavia,
  silas, valerie, winston) show the default beaver.
- `manager` stays because older data still carries `beaver-manager.*` URLs;
  Dexter now resolves to his own `dexter` portrait.

### Owner-approved portraits (2026-12-09)

The owner approved a new portrait set on 2026-12-09. Barnaby now uses the old
Maxwell image; maxwell, oliver, cornelius, penelope and eleanor have new art;
dexter, gideon and theodore are new keys. Every copy of a changed key was
replaced in the same release (same key, same image). The resolver matches an
employee's own name before the generic intern rule, and the role term
"meridian" now points at Octavia, the Meridian lead.

The JPEG originals kept here are only those that SupportV8's data and APIs still
carry as URLs (workforce, chat and marketplace records): analyst, arthur,
barnaby, curator, eleanor, intern, manager, receptionist, sophia and vivian.
The UI never downloads them for a portrait slot. The portrait is illustration
only: it never implies identity, hiring, readiness or authority.

## Original SHA-256 (from the bundle's originals.sha256)

| Asset | SHA-256 |
| --- | --- |
| beaver-analyst.jpg | `9af99cfac4da1074436c8a5f5402c6e69761f22f19ca5284cb69f782ca8d9c72` |
| beaver-arthur.jpg | `fc771c883a552029acfce3d2c9a33b4101b5e11aee8c0c5d30406093b4d61c6f` |
| beaver-barnaby.jpg | `afd8d73d87fe8418584c848899f18258090a2c94905d1832f5e24e840bfb746d` |
| beaver-curator.jpg | `2e4712ac1a2a5b07b91d902e880c2f87b1b2a855a3588c8372fab70375862700` |
| beaver-eleanor.jpg | `3b4ba397ae141494a82fbfa1ff0220a350ac56aa2a23bfe8ef61f132c0269312` |
| beaver-intern.jpg | `cb391264e0ec87b65879ec20f9996d07b0826258a9b41a35a1bc3e59d9c698b4` |
| beaver-manager.jpg | `8cd629411ac15e91541d6462660245f9f8701e2e98b709d0c4d5b5466e402786` |
| beaver-receptionist.jpg | `4e2870c2e77bf6b1432418fb110632c927cc59e17b2aafd765acc54f80c97147` |
| beaver-sophia.jpg | `22d18326cb4d259d0a5a3891246b750cec9ca3f55c5ce8a936b1b70c0782a1db` |
| beaver-vivian.jpg | `478dccaabe6be3b6ae5ae884c1efdbc13c7aee3d4dd90d8c6e4fcb5b02053e31` |

Originals of the WebP-only keys changed or added on 2026-12-09 (no JPEG shipped here):

| Original | SHA-256 |
| --- | --- |
| beaver-cornelius.jpg | `ac10b3ca1621e16750c558a2b59e117934d8c0e36843fb33803ad01bcc6c9600` |
| beaver-dexter.jpg | `bf3b489eb7b2d09ba99a756ca8c9cc3aa1193b2e7b2deb26b45c6dbefb42b8ab` |
| beaver-gideon.jpg | `96e142216f867b415425630910856ae1c53e71a656dfd3efa970eec0ba017f36` |
| beaver-maxwell.jpg | `a621b0b6c9a5c799229acd6fce86c6e7f1a8f583cac245d33d79d5272aa5c598` |
| beaver-oliver.jpg | `4acbee5d2795f8c14816d1e21ca559f0772da7e18fb44a55637732d1f130f878` |
| beaver-penelope.jpg | `c7b373ded38da4050500505ff7fc34fc83d4ee289dcc78185fe00950ad343d32` |
| beaver-theodore.jpg | `330d1884484d3e1416371ed9d471a88109f8d9670c171f0bf38069a457fd229a` |
