"""Run against an unminified sdkjs/pdf/src/viewer.js or desktop word/sdk-all.js."""
import subprocess
import sys
from pathlib import Path
from pdf_scroll import optimize

source = optimize(Path(sys.argv[1]).read_text(encoding="utf-8"))
assert optimize(source) == source
start = source.index('this.pdfScrollFrame = null;')
end = source.index('this.onLoadModule = function()', start)
close = source.index('this.close = function()', end)
stop = source.index('this.file.close();', close)
subprocess.run(["node", "-"], check=True, input="""
const assert = require('node:assert/strict');
let frame=null, resume=null, draws = 0;
const window = {
  requestAnimationFrame(fn) { assert.equal(frame, null); frame=fn; return 1; },
  cancelAnimationFrame() { frame=null; },
  setTimeout(fn) { resume=fn; return 2; },
  clearTimeout() { resume=null; }
};
function Viewer() {
""" + source[start:end] + source[close:stop] + """
  };
}
const v = new Viewer();
Object.assign(v, {
  Api: {WordControl:{}}, initPaintDone:true, height:600, pdfPaintedY:0,
  file:{isValid:()=>true}, UpdateDrDocDrawingPages(){}, onUpdateOverlay(){},
  _paint(){ this.pdfPaintedY = this.scrollY; draws++; }, paint(){ draws++; }
});
const tick = () => {const f=frame; frame=null; f();};
for(let i=0; i<=300; i++) v.scrollVertical(i,1000);
v.scrollHorizontal(35,100);
assert.equal(v.scrollY,300);
assert.equal(v.scrollX,35);
assert.equal(draws,0);
tick();
assert.equal(draws,1);
const callback=resume; resume=null; callback();
assert.equal(draws,2);
v.scrollVertical(305,1000);
tick();
assert.equal(resume,null);
v.scrollVertical(800,1000);
tick();
assert.equal(typeof resume,'function');
v.scrollVertical(850,1000);
v.close();
assert.equal(frame,null);
assert.equal(resume,null);
v.disabledPaintOnScroll=true;
v.scrollVertical(900,1000);
assert.equal(frame,null);
""", text=True)
