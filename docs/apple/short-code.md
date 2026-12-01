# Sharing a setup with a short code (version 2)

How ROVE passes a setup from one device to another with an 8-character code. Windows has this
version from 0.4.5. **The Apple app needs to move to it**: version 1 (below) had the roles the other
way round, and the two versions do not work together.

The Windows code is `ui/src/lib/setupCode.ts`, with its checks in `ui/src/lib/setupCode.test.ts`
(the vectors below, X25519 against the platform's own, both sides against each other through a
stand-in mailbox) and a round trip through ntfy.sh in `setupCode.live.test.ts`
(`ROVE_SHORT_CODE_LIVE=1`). The screens are in `ui/src/screens/settings/share.tsx`.

## What changes from version 1

- **The sender shows the code, the receiver types it.** One button, Create code, on the device
  that has the setup. The long code (45 characters) is no longer shown or typed anywhere; it
  still exists underneath, sealed inside the exchange.
- The proof is made by the device that types the code (the receiver) and checked by the one
  that shows it (the sender), which is still the side that gets one guess per code.
- A new message, `setup`, carries the sealed long code from sender to receiver.
- New labels everywhere (`v: 2`, topic salt, CPace channel, key label, additional data), so a
  version 1 device and a version 2 device never mistake each other's messages.

Unchanged: the code (alphabet, 40 bits, `XXXX-XXXX`, normalising), the ten minutes, the mailbox
(ntfy.sh and its requests), the CPace construction, LEB128 `lv`, name cleaning, AES-256-GCM
sealing, base 64 fields.

## What the person sees

- **Sending device** (Settings › Share your setup): the ticks for what goes, then **Create code**.
  It shows `XXXX-XXXX`, "On the other device, open Use a code and type this. Good for 9:41.",
  **New code**, and what is in it. When the other device takes it: "Sending to <device>…", then
  "Sent to <device>". Closing the window cancels the code and deletes the copy, unless the
  setup was handed over and not yet confirmed (then: "<device> did not answer", with Stop sharing).
- **Receiving device** (Settings › Use a code, or first-run setup): a field for the 8 characters
  (the hyphen goes in as you type), Continue, and From a file. While it works: "Looking for the
  device showing that code…", "Found <device>. Waiting for the setup…", "Opening the setup from
  <device>…". Then the usual preview (what is in it, Add or Replace).

## Overview

```
sender (shows the code)          mailbox (ntfy.sh)                 receiver (types it)
make the long code L (PrivateBin)
make code C, topic T = topic(C)
POST T  offer ──────────────────►  T
listen on T                                            ◄──── GET T poll (since 15m)
                                                             pick the offer, check its age
                                   T  ◄───────────────────── POST T  answer (share, proof)
check proof                                                  listen on T
POST T  setup (sealed L) ───────►  T  ─────────────────────► open L, fetch it from PrivateBin
listen on T                        T  ◄───────────────────── POST T  done (sealed)
read done: delete the PrivateBin copy                        show the preview
```

## 1. The code

As version 1: Crockford's base 32 (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), 5 random bytes written 5
bits at a time from the most significant bit, shown `XXXX-XXXX`. Typed text is upper-cased; white
space and `- – — _ . :` dropped; `O` read as `0`, `I` and `L` as `1`; it must then be exactly 8
characters of the alphabet. Good for 600 s from the offer.

## 2. The mailbox and its topic

- `https://ntfy.sh/`, no account; requests as version 1: `POST /<topic>` (body ≤ 4,096 bytes),
  `GET /<topic>/json?poll=1&since=15m`, `GET /<topic>/json?since=<message id>` (held open;
  reconnect after 2 s doubling to 20 s, from the last id seen). Only `"event": "message"` lines.
- Topic: `"rove-"` + lower-case hex of `PBKDF2-HMAC-SHA256(password = the normalised code,
  salt = "rove setup mailbox v2", iterations = 200000, length = 16 bytes)`.

## 3. Messages

JSON objects with `"rove": "setup-code"`, `"v": 2` and a `"step"`; anything else is ignored. Byte
fields are standard base 64 with padding; `sid` is 16 bytes.

| Step | Sent by | Fields |
|---|---|---|
| `offer` | sender | `sid` (16 random bytes, new for each code), `share` (32 bytes), `name` |
| `answer` | receiver | `sid` (the offer's), `share` (32 bytes), `name`, `proof` (32 bytes) |
| `setup` | sender | `sid`, `sealed` (the long code) |
| `done` | receiver | `sid`, `sealed` (how it went) |
| `refused` | sender | `sid`: an answer's proof did not pass; this code is finished |
| `closed` | sender | `sid`: the code is no longer shown (New code, window closed, ten minutes over) |

`name`: trimmed, control characters removed, at most 80 characters, never empty ("Windows PC",
"iPhone"). Both sides put the names in the proofs, so clean your own the same way.

## 4. The exchange (CPace over X25519)

`lv(x)` is `x` with its length in front as LEB128.

1. **Generator.** `dsi = lv("CPace255")`, `prs = lv(code)`, `pad` = `max(0, 128 − len(dsi) −
   len(prs) − 1)` zero bytes: `h = SHA-512(dsi ‖ prs ‖ lv(pad) ‖ lv("ROVE setup code 2") ‖
   lv(sid))`. First 32 bytes, `r[31] &= 0x7F`, little-endian mod p = 2²⁵⁵ − 19, Elligator 2 to
   Curve25519 (RFC 9380 §6.7.1, Z = 2), u-coordinate as 32 bytes little-endian: G.
2. **Shares.** Each side picks 32 random bytes `s`; its share is `X25519(s, G)`.
3. **Secret.** `K = X25519(s, their share)`; all zero is a failure (for the sender: a wrong code).
4. **Keys.** Sender = the device that shows the code; receiver = the one that types it.
   `transcript = lv(sid) ‖ lv(senderShare) ‖ lv(senderName) ‖ lv(receiverShare) ‖
   lv(receiverName)`. `isk = SHA-512(lv("CPace255_ISK") ‖ lv(K) ‖ transcript)`.
   `okm = HKDF-SHA256(ikm = isk, salt = sid, info = "ROVE setup code keys 2", length = 96)`:
   bytes 0–31 `proveReceiver`, 32–63 `setup`, 64–95 `done`.
5. **Receiver's proof** (in `answer`): `HMAC-SHA256(key = proveReceiver, "receiver" ‖ transcript)`.
6. **Sealed parts.** AES-256-GCM, random 12-byte nonce, `sealed = base64(nonce ‖ ciphertext ‖ tag)`.
   - `setup`: key `setup`, additional data `"ROVE setup code setup 2"`, plaintext
     `{"code":"<the long code, with hyphens>"}`.
   - `done`: key `done`, additional data `"ROVE setup code done 2"`, plaintext
     `{"received":true}`, `{"error":"fetch"}` or `{"error":"notASetup"}`.

Test vectors for version 2 (same codes and `sid`s as version 1's):

| Code | Topic | sid | Generator G |
|---|---|---|---|
| `7KQ2M9XD` | `rove-abfb62d39ddde79d75a03f2206c0ad6a` | `50fd9a063c1abff00e30d91bf5f9a084` | `324ecd07fd322b18886c75d55b68f9d058164ba2a14b7b504751cb7ed1ee145b` |
| `00000000` | `rove-71f3f468b6417217b8ac12ad8268dc59` | `ab737d51acc5fe65b3214cde4acc7b95` | `6c175fe8e3b222f2095be354bd2f2dea29f759526c5f717d2c09c74a752dee09` |
| `ZZZZZZZZ` | `rove-ec0254e730667f57a53350de4c3e2533` | `5bb377b09cd0604e6ec63a0288d3150e` | `aa8818280338861bba8660020ee82867ab9cc0ec0045dbad05fba11b9b73df2c` |
| `7KQ2M9XE` | `rove-7a1affcdf756ebebe2d3add9673ccde4` | `270e87afb7f946d51b4e342ecd1c325f` | `b4ed8d6c7187c7280600b61c5e8173202d9535cbde3f5a09ea1b768b959b2f6b` |

With version 1's labels (`"rove setup mailbox v1"`, `"ROVE setup code 1"`) the Windows code
reproduces the Apple app's version 1 vectors exactly, which checks the shared construction.

## 5. The sending device (shows the code)

1. Make the long code from what is ticked (sealed, kept at paste.unredacted.org or
   privatebin.net, delete token in memory). Then make a code, derive the topic, pick `sid` and a
   scalar, post the `offer`. If the post fails, say "No internet" with Try again.
2. Listen from the offer's id. Ignore everything but an `answer` with this `sid` and a well-formed
   `name`, `share` and `proof`. The first one is the code's only guess.
   - Proof fails (or the share gives all zeros): post `refused`, make a new code at once, say
     "Someone typed a code that did not match. Here is a new one."
   - Proof passes: post `setup`, then listen from its id for up to 120 s for this `sid`:
     a `done` that opens under `done` → `received: true`: delete the copy, "Sent to <device>";
     with an error, or `closed`: say so; a `done` that does not open is ignored; nothing in
     120 s: keep the copy, say the device did not answer, offer Stop sharing.
3. After 600 s with no answer post `closed` ("The code ran out", New code). New code or closing
   the window also posts `closed`; closing deletes the copy unless it was handed over.

## 6. The receiving device (types the code)

1. Normalise what was typed; if it is not 8 characters, say so without any request.
2. `GET /<topic>/json?poll=1&since=15m`; if no offer, look twice more 1.5 s apart.
3. Take the **earliest** `offer` whose `sid` has no `answer`, `refused` or `closed` on the topic
   (an answer means someone already used the code). None at all: "No device is showing that
   code". Only used ones: "That code was already used, or the other device closed it". Older
   than 630 s by the service's clock (the poll's HTTP `Date`, else this device's): "run out".
4. Compute the keys, post the `answer`, listen from its id for up to 120 s for this `sid`:
   `setup` that opens under `setup` and holds `code` → go on; one that does not open is ignored;
   `refused` → the code did not match; `closed` → the other device closed it; nothing → it did
   not send the setup.
5. Fetch and open the long code exactly as typing it used to (`shareCode.ts`, `share.ts`), post
   `done` with `{"received":true}` or the error, and show the preview.

## 7. What it protects against

As version 1. The mailbox sees topics, timings, names, shares and ciphertext; a recording gives
nothing to test codes against offline. Posting needs the topic, which needs the code (or a
GPU-year of PBKDF2 within ten minutes), and then gets one guess: the sender takes one answer per
code and a wrong one ends it. Only the device whose proof passed can open `setup`; a forged
`refused` or `closed` can only make a side give up; a forged `done` or `setup` does not open.
Every message carries the code's own `sid`, and the keys cover the `sid`, both shares and both
names.

## Version 1 (Apple app before this)

The receiving device showed the code and the sending device typed it; the sender's `answer`
carried the proof (`HMAC(proveSender, "sender" ‖ transcript)`, `okm` bytes 0–31, 128 bytes long
with `setup` at 64–95 and `answer` at 96–127) and the sealed long code
(`"ROVE setup code answer 1"`); the receiver's `done` used key `answer` and
`"ROVE setup code done 1"`. Labels: `v: 1`, salt `"rove setup mailbox v1"`, channel
`"ROVE setup code 1"`, info `"ROVE setup code keys 1"`. Its vectors:

| Code | Topic | sid | Generator G |
|---|---|---|---|
| `7KQ2M9XD` | `rove-2d3e815002f69a59d788a9fbf881412e` | `50fd9a063c1abff00e30d91bf5f9a084` | `f72c96669d07a645c7b1f4eed890195f7df07e680c228ea95050e0cff214d376` |
| `00000000` | `rove-0672b773294fea3d9ecc959098cc1b99` | `ab737d51acc5fe65b3214cde4acc7b95` | `f3059455cf625add3478e583868de9a6caffe33ab910ca17ce23955ea13f9e5f` |
| `ZZZZZZZZ` | `rove-47a55aa4488fc63fbc7db2ab8f1ee741` | `5bb377b09cd0604e6ec63a0288d3150e` | `3994ac70b22ccb8e20ec0b5e393c0f4462d60cbd9f6ccfc55dfa5cdece46bf38` |
| `7KQ2M9XE` | `rove-8444e510a7e59db591ab5e945ff0c199` | `270e87afb7f946d51b4e342ecd1c325f` | `eee6d10809c4272ca2dd340ec0311de998755ec2b4286672086ede9d3ca5eb68` |
