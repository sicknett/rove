# Getting a setup with a short code

How ROVE on Apple devices passes a setup from one device to another with an 8-character code,
set out exactly enough for the Windows app to add the same two screens ("Get a setup from
another device" and "Send with a code") and work with Apple devices in both directions.

The Apple code is `apple/Rove/Rove/Sharing/SetupCodeWire.swift` (codes, topics, messages),
`SetupMailbox.swift` (the mailbox), `SetupCodeReceiver.swift`, `SetupCodeSender.swift`, and the
exchange in `apple/Rove/Rove/Nearby/NearbyCrypto.swift`. The checks are
`apple/Rove/Tools/nearby_checks.sh` (with `Tools/NearbyChecks/setupcode.swift`, an independent
Python reference in `Tools/NearbyChecks/reference.py`, and a stand-in mailbox in
`Tools/test_ntfy.py`).

## On Windows

`ui/src/lib/setupCode.ts` (code, topic, exchange, mailbox, both sides) with its checks in
`setupCode.test.ts`: the four test vectors below, X25519 against the platform's own, and both
sides against each other through a stand-in mailbox. `setupCode.live.test.ts` runs a round trip
through ntfy.sh (`ROVE_SHORT_CODE_LIVE=1`). The screens are in `ui/src/screens/settings/share.tsx`:
Settings → Data → Use a code shows a short code first ("Have a longer code?" for the long one),
and Create a code has Send with a code. Windows calls itself "Windows PC". The long code
(45 characters, `ui/src/lib/shareCode.ts`) is unchanged and still works everywhere.

## What the person sees

- **Receiving device** (Settings › Share your setup › Get a setup from another device, or Use a
  setup code, or first-run setup's "Use a setup code"): a code `XXXX-XXXX`, "Waiting for the
  other device. Good for 9:41.", **New code**, and "On the other device open Settings › Share your
  setup, choose what to send, and type this code." Under it: "Have a longer code?" (the long-code
  entry) and "Receive from a nearby device".
- **Sending device** (Settings › Share your setup › Send with a code): the usual ticks for what
  goes, then **Send with a code**, then a field for the 8 characters (the hyphen is put in as you
  type), then Send. It shows "Looking for the device showing that code…", "Found <device>.
  Encrypting the setup…", "Sent. Waiting for <device> to open it…", then "Sent to <device>" with
  what was sent.
- The receiving device then shows the usual preview (what is in it, Add or Replace).

## Overview

```
receiver                          mailbox (ntfy.sh)                       sender
make code C, topic T = topic(C)
POST T  offer  ─────────────────►  T
listen on T (stream)                                     ◄──── GET T poll (since 15m)
                                                                 pick the offer, check its age
                                                                 make the long code L (PrivateBin)
                                   T  ◄───────────────────────── POST T  answer (proof, sealed L)
check proof, open L ◄────────────  T                              listen on T (stream)
fetch L from PrivateBin, open it
POST T  done (sealed) ──────────►  T  ──────────────────────────► read done: received
show the preview                                                  delete the PrivateBin copy
```

The code is never sent anywhere. It is the password of a password-authenticated key exchange
(CPace over X25519), and, stretched, the name of the mailbox topic. Everything posted is either
public by design (a share point, a device name, an exchange id) or sealed with AES-256-GCM under
keys only the two devices have.

## 1. The code

- Alphabet: Crockford's base 32, the long code's alphabet: `0123456789ABCDEFGHJKMNPQRSTVWXYZ`.
- Making one: 5 random bytes (40 bits) written in that alphabet, 5 bits at a time from the most
  significant bit (exactly `toBase32` of the long code; 40 bits give 8 characters with no
  padding).
- Shown as `XXXX-XXXX` (first four, a hyphen, last four).
- Reading what was typed (`normalise`): upper-case it; drop white space and any of `- – — _ . :`;
  read `O` as `0`, and `I` and `L` as `1`. The result must be exactly 8 characters, all from the
  alphabet; otherwise it is not a code (U is not in the alphabet). This normalised form is what
  every later step uses.
- Good for ten minutes (600 s) from when the receiver posts its offer.

## 2. The mailbox and its topic

- Service: `https://ntfy.sh/` (no account). The Apple debug build can point elsewhere with
  `--debug-mailbox-base <url>`.
- Topic: `"rove-"` followed by the lower-case hex of
  `PBKDF2-HMAC-SHA256(password = the normalised code as ASCII, salt = "rove setup mailbox v1"
  (ASCII), iterations = 200000, length = 16 bytes)`: 37 characters in all.
  The stretching matters: a plain hash of 40 bits could be reversed by the mailbox in about a
  minute on one graphics card, giving it the code, and with the code it could sit in the middle
  of the exchange. With 200,000 rounds, working back from a topic takes about a GPU-year, far
  beyond a code's ten minutes. (Web Crypto: `deriveBits({name: "PBKDF2", salt, iterations:
  200000, hash: "SHA-256"}, key, 128)`.)
- Requests used (ntfy's own API, https://docs.ntfy.sh/publish/ and /subscribe/api/):
  - `POST /<topic>` with the message as the body (UTF-8 JSON text, never more than 4,096 bytes;
    larger bodies become attachments on ntfy, which ROVE never sends). Answer: one JSON object,
    `{"id", "time", "expires", "event": "message", "topic", "message"}`.
  - `GET /<topic>/json?poll=1&since=15m`: the cached messages of the last 15 minutes, one JSON
    object a line, then the connection closes.
  - `GET /<topic>/json?since=<message id>`: the messages after that one, then each new message as
    it is posted, with `{"event": "keepalive"}` lines about every 45 s.
  Only lines with `"event": "message"` are read; their `"message"` field is the posted text and
  `"time"` is the service's clock in seconds.
- ntfy.sh limits each address to 60 requests at once, then one every five seconds, and keeps
  messages 12 hours. The receiver therefore keeps one connection open rather than polling.
  ntfy.sh writes its cache in batches, so a message posted a moment ago may be missing from a
  poll for a second or so.

## 3. Messages

Every message is a JSON object with `"rove": "setup-code"`, `"v": 1` and a `"step"`. Anything
else on the topic (another purpose, another version, plain text) is ignored. Byte fields are
standard base 64 with padding. `sid` is always 16 bytes.

| Step | Sent by | Fields |
|---|---|---|
| `offer` | receiver | `sid` (16 random bytes, new for each code), `share` (32 bytes), `name` |
| `answer` | sender | `sid` (the offer's), `share` (32 bytes), `name`, `proof` (32 bytes), `sealed` |
| `done` | receiver | `sid`, `sealed` |
| `refused` | receiver | `sid`: an answer's proof did not pass; this code is finished |
| `closed` | receiver | `sid`: the code is no longer shown (New code, the screen left, the ten minutes over) |

`name` is the device's name as shown to the other person ("Living room Apple TV", "iPhone"):
trimmed of white space, with control characters removed, at most 80 characters, never empty.
Clean your own name the same way before using it, because both sides put the names in what the
proofs cover.

Example offer:

```json
{"name":"Apple TV","rove":"setup-code","share":"4BiaJIuWyoxWQKOOrd5mnk3XU9+uT6LiyB8RNhlOGiE=","sid":"ZvVqiNxxV6qo0u4g8EO7RQ==","step":"offer","v":1}
```

## 4. The exchange (CPace over X25519)

The same construction as Send to a device nearby (`NearbyCrypto.swift`), with its own channel
name and key label, so a share made for one never fits the other.

`lv(x)` is `x` with its length in front as LEB128 (one byte for anything under 128 bytes).

1. **Starting point.** With `dsi = lv("CPace255")` and `prs = lv(code)` (the 8 normalised ASCII
   characters), `pad` = `max(0, 128 − len(dsi) − len(prs) − 1)` zero bytes:
   `h = SHA-512(dsi ‖ prs ‖ lv(pad) ‖ lv("ROVE setup code 1") ‖ lv(sid))`. Take its first 32
   bytes, clear the top bit of the last (`r[31] &= 0x7F`), read them little-endian as a number
   modulo p = 2²⁵⁵ − 19, and map it to Curve25519 with Elligator 2 (RFC 9380 §6.7.1,
   `map_to_curve_elligator2` with Z = 2), keeping the u-coordinate as 32 bytes little-endian:
   that is the generator G.
2. **Shares.** Each side picks 32 random bytes `s` and its share is `X25519(s, G)`.
3. **Secret.** `K = X25519(s, their share)`. An all-zero result (a share of low order) is a
   failure: for the receiver it counts as a wrong code.
4. **Keys.** `transcript = lv(sid) ‖ lv(senderShare) ‖ lv(senderName) ‖ lv(receiverShare) ‖
   lv(receiverName)` (names as UTF-8). `isk = SHA-512(lv("CPace255_ISK") ‖ lv(K) ‖ transcript)`.
   `okm = HKDF-SHA256(ikm = isk (64 bytes), salt = sid, info = "ROVE setup code keys 1",
   length = 128)`: bytes 0–31 `proveSender`, 32–63 `proveReceiver` (unused here), 64–95 `setup`,
   96–127 `answer`.
5. **Sender's proof.** `HMAC-SHA256(key = proveSender, "sender" ‖ transcript)`, 32 bytes.
6. **Sealed parts.** AES-256-GCM with a random 12-byte nonce; `sealed` is
   `base64(nonce ‖ ciphertext ‖ 16-byte tag)`.
   - In `answer`: key `setup`, additional data `"ROVE setup code answer 1"`, plaintext
     `{"code":"<the long code, as shown with hyphens>"}`.
   - In `done`: key `answer`, additional data `"ROVE setup code done 1"`, plaintext
     `{"received":true}`, or `{"error":"fetch"}` (the copy could not be fetched) or
     `{"error":"notASetup"}` (it could not be opened or read).

Test vectors (from the checks; `sid` and the generator in hex):

| Code | Topic | sid | Generator G |
|---|---|---|---|
| `7KQ2M9XD` | `rove-2d3e815002f69a59d788a9fbf881412e` | `50fd9a063c1abff00e30d91bf5f9a084` | `f72c96669d07a645c7b1f4eed890195f7df07e680c228ea95050e0cff214d376` |
| `00000000` | `rove-0672b773294fea3d9ecc959098cc1b99` | `ab737d51acc5fe65b3214cde4acc7b95` | `f3059455cf625add3478e583868de9a6caffe33ab910ca17ce23955ea13f9e5f` |
| `ZZZZZZZZ` | `rove-47a55aa4488fc63fbc7db2ab8f1ee741` | `5bb377b09cd0604e6ec63a0288d3150e` | `3994ac70b22ccb8e20ec0b5e393c0f4462d60cbd9f6ccfc55dfa5cdece46bf38` |
| `7KQ2M9XE` | `rove-8444e510a7e59db591ab5e945ff0c199` | `270e87afb7f946d51b4e342ecd1c325f` | `eee6d10809c4272ca2dd340ec0311de998755ec2b4286672086ede9d3ca5eb68` |

## 5. The receiving device

1. Make a code, show it, derive the topic, pick `sid` and a scalar, post the `offer`. If the post
   fails, show "No internet" with Try again.
2. Open `GET /<topic>/json?since=<the offer's id>` and read messages. Reconnect when it drops
   (after 2 s, doubling to at most 20 s), from the last message id seen.
3. Ignore everything that is not an `answer` with this offer's `sid` and well-formed `name`,
   `share`, `proof` and `sealed`. The first such answer is the code's only guess: stop listening.
   - Compute the keys. If the share fails or the proof does not verify: post `refused`, then make
     a new code at once and say "That code didn’t match. Here is a new one."
   - If the proof passes but `sealed` does not open, or does not hold a long code: post `done`
     with `{"error":"notASetup"}`, say so.
   - Otherwise fetch and open the long code exactly as typing it would (`shareCode.ts`,
     `share.ts`), then post `done` with `{"received":true}` (or the error) and show the preview.
4. After 600 s with no answer, stop listening, post `closed`, and show "The code ran out" with
   New code. New code or leaving the screen also posts `closed` for the old code.

## 6. The sending device

1. Normalise the typed code (step 1); if it is not 8 characters, say so without any request.
2. Derive the topic, `GET /<topic>/json?poll=1&since=15m`. If no offer is found, look twice more
   1.5 s apart (ntfy's cache batching), then say "No device is showing that code". A mistyped
   code therefore costs the receiving device nothing: it reads a different, empty topic.
3. Choose the **earliest** `offer` whose `sid` has no later `done`, `refused` or `closed` on the
   topic. (The real receiver posts first, before anyone else could know the topic.) If the only
   offers are ended, say the device "no longer shows that code". If the chosen offer is older than
   630 s by the service's clock (the HTTP `Date` header of the poll, or this device's clock), say
   the code has run out.
4. Make the long code from what is ticked, as Create a code does (sealed and kept at
   paste.unredacted.org or privatebin.net, with that service's delete token kept in memory).
5. Post the `answer`, then listen from its id for up to 120 s for a reply with this `sid`:
   - `done` that opens under `answer` with `received: true`: delete the PrivateBin copy with its
     delete token, and show "Sent to <device>".
   - `done` with an error, `refused` or `closed`: delete the copy, say what happened.
   - A `done` that does not open is ignored (anyone could post one).
   - Nothing in 120 s: keep the copy (offer Stop sharing) and say the device did not answer.

## 7. What it protects against

- **The mailbox, or anyone reading the topic:** sees topics, timings, device names, share points
  and ciphertext. CPace means a recording gives nothing to test codes against offline; the long
  code inside is sealed under a key made from the exchange.
- **Someone posting to the topic:** first they need the topic, which takes the code (or a
  GPU-year of PBKDF2 against the topic within ten minutes). With it they get one guess: the
  receiver takes one answer per code and a wrong one ends the code. Forged `refused` or `closed`
  messages can only make the sender give up; a forged `done` does not open.
- **Replays:** every message carries the offer's `sid`, new for each code, and the keys cover the
  `sid`, both shares and both names, so nothing from another exchange fits.
- **Other purposes:** the `rove`/`v`/`step` labels, the CPace channel "ROVE setup code 1", the key
  label and the AES additional data all differ from Send to a device nearby's.
