# Offline 4K render of a real-time scene

A real-time page can render a clean 4K master frame by frame on a good GPU (done on an M2 Max in Chrome):

- A separate `render.html` (same bundle) with `?step=1&render=1` and quality overrides (`sky=2&shadow=8192`).
- **Step mode**: the page advances trailer time by exactly 1/24 s per frame (everything is a function of `T`).
- **Sub-frames**: N per frame over a 180° shutter, with reprojection motion blur filling the gaps
  (`mbScale = 1/N + (mb−1)`, cap 64, max 70 px × scale).
- **Encode in the browser**: GPU pack to I420P10 (BT.709 limited) → WebCodecs VP9 profile 2
  (`vp09.02.51.10.01.01.01.01.00`, `bitrateMode: 'quantizer'`, q 10; VBR was blocky) → webm-muxer in 24 s parts,
  written straight to a folder the user picks (File System Access API — needs one click from the user).
- **End card and audio**: draw the DOM end card onto a canvas texture per frame; mix audio with an OfflineAudioContext
  (music + ambience at 50 Hz updates) into a float WAV.
- **Final encode with ffmpeg** in 2 s / 48-frame chunks with `.done` markers (resumable). **Encode each chunk straight to
  MP4** and join with the concat demuxer `-c copy` — concatenating raw Annex-B HEVC/H.264 loses B-frame timestamps and
  plays with frames jumping back.
- Deliverables: H.265 10-bit master (~60 Mbps) + H.264 for social (AAC 320k after `alimiter=limit=0.891`).
- Write outputs to the user's chosen drive; ask before using the system disk.
