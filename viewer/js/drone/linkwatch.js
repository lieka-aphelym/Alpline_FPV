// fpv3d — the measured set of warnings: what the radio's own link statistics say, next to the predicted set
// (warn.js, from the terrain model). Asked for after the field test of 29 Nov 2026, where the model predicted
// shadows the real link never felt. Only the control link (ExpressLRS / Crossfire link statistics) is measured:
// a DJI video link sends nothing to the radio.
//   good     nothing to say
//   fading   LQ under 90 % for 2 s, or SNR at 2 dB or less while the transmitter is already at 250 mW or more
//            (at 10-100 mW a low SNR is normal: dynamic power still has room, the field test had SNR 1 dB at LQ 100 %)
//   weak     LQ under 70 %             bad   LQ under 50 % (turn back)
//   lost     no link statistics for `lostAfter` s
// The telemetry downlink (what brings these numbers back) is reported too when its own LQ falls.
// Pure: tests/test_warn.mjs checks it in Node.

export function createLinkWatch({ hold = 2, lostAfter = 2.5 } = {}) {
  let lowSince = null, last = null;
  function update(L, t) {                 // L: latest link values {lq, snr, rssi1, rssi2, tx_power, down_lq}; t: seconds
    if (!L || L.lq == null) return (last = { level: 'none', text: 'No link data', detail: 'waiting for the radio' });
    const lq = L.lq, snr = L.snr, pw = L.tx_power, rssi = Math.max(L.rssi1 ?? -999, L.rssi2 ?? -999);
    const parts = [`LQ ${Math.round(lq)} %`, snr != null ? `SNR ${snr} dB` : null, rssi > -999 ? `${rssi} dBm` : null,
      pw != null ? `${pw} mW` : null].filter(Boolean);
    if (L.down_lq != null && L.down_lq < 70) parts.push(`telemetry LQ ${L.down_lq} %`);
    const detail = parts.join(', ');
    if (lq < 90) lowSince ??= t; else lowSince = null;
    let r;
    if (lq < 50) r = { level: 'bad', text: 'Signal weak, turn back', detail };
    else if (lq < 70) r = { level: 'weak', text: 'Signal weak', detail };
    else if ((lowSince != null && t - lowSince >= hold) || (snr != null && snr <= 2 && (pw ?? 0) >= 250)) {
      r = { level: 'fading', text: 'Link fading', detail };
    } else r = { level: 'good', text: 'Link good', detail };
    return (last = r);
  }
  return {
    update,
    /** no link statistics for `age` seconds */
    silent(age) { return (last = { level: 'lost', text: 'Signal lost', detail: `no link data for ${Math.round(age)} s` }); },
    reset() { lowSince = null; last = null; },
    get last() { return last; },
    lostAfter,
  };
}
