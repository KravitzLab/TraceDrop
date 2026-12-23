# TraceDrop

A portrait arcade game for rapid annotation of five-minute processed fiber photometry recordings. Swipe left for bad, right for good, or let the trace fall to record no response. Keyboard and on-screen buttons also work. A round lasts 20 trials with a five-second time limit per trial; one point is awarded per completed decision, not correctness.

The GitHub Pages site includes 562 anonymized real snippets and can also load a local `traces.json` file containing an array of trace objects. Each object has an opaque `trace_id`, `offset_s`, `sample_interval_s`, and `z` array (whole-recording corrected z-scores). No raw fluorescence or reference channel is used. The game uses a fixed vertical range of −5 to +10 SD without axes. Clipped values are indicated. Sampling pools promote diversity across waveform shapes, not validated quality categories.

The game processes files locally and stores ratings in the browser. CSVs contain session and participant IDs, trace IDs, outcomes, response and exposure times, input method, timestamps and protocol version. No data are sent to a server.
