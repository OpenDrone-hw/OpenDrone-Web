#!/bin/sh
# Regenerate ../chips.ts from the KiCad boards (read-only) and the board GLBs.
# Run from this folder: sh run.sh. Needs python3 with sexpdata, numpy, node.
set -e
H=/Users/stan/Incutec/OpenDrone/hardware
M=../../../../../public/models
W=$(mktemp -d); HERE=$(pwd)
for b in "OpenESC-30x30/hardware/4in1" "OpenFC-Lite/hardware/OpenFC" "OpenRX-Mono/hardware/OpenRX-Mono" \
         "OpenESC-20x20/hardware/4in1-mini" "OpenFC-Lite-Mini/hardware/OpenFC" "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL"; do
  python3 parse_pcb.py "$H/$b.kicad_pcb" > "$W/$(echo $b | cut -d/ -f1).json"
done
for f in od5/board-OpenFC-Lite od5/board-OpenRX-Mono od5/board-OpenESC-30x30-4in1 \
         od3/board-OpenFC-Lite-Mini od3/board-OpenRX-Lite-UFL od3/board-OpenESC-20x20-4in1-mini; do
  node decode.mjs "$M/$f.glb" "$W/$(basename $f).verts.json"
done
cd "$W" && python3 "$HERE/orient.py" && python3 "$HERE/gen.py" && python3 "$HERE/emit_chips.py" && cp chips.ts "$HERE/../chips.ts"
echo "wrote ../chips.ts (work dir $W)"
