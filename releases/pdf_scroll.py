"""Apply to sdkjs/pdf/src/viewer.js or the unminified desktop word SDK before signing."""
from pathlib import Path
import sys


def optimize(source):
    if 'this.queuePdfScrollPaint = function' in source:
        return source
    start = source.index('this.scrollHorizontal = function(pos, maxPos)')
    end = source.index('this.onLoadModule = function()', start)
    block = source[start:end]
    paint = """if (this.disabledPaintOnScroll != true) {
				this._paint();
				this.onUpdateOverlay();
			}"""
    if block.count(paint) != 2:
        raise ValueError('Unexpected PDF scroll handlers')
    schedule = """this.pdfScrollFrame = null;
		this.pdfScrollUntil = 0;
		this.pdfScrollResume = null;
		this.queuePdfScrollPaint = function() {
			if (this.disabledPaintOnScroll)
				return;

			// Keep coordinates synchronous for hit testing. Draw the latest position once.
			if (!this.initPaintDone || !window.requestAnimationFrame) {
				this._paint();
				this.onUpdateOverlay();
				return;
			}
			this.pdfScrollUntil = performance.now() + 100;
			if (this.pdfScrollFrame !== null)
				return;
			const oldY = this.pdfPaintedY;
			this.pdfScrollFrame = window.requestAnimationFrame(() => {
				this.pdfScrollFrame = null;
				if (!this.disabledPaintOnScroll && this.file && this.file.isValid()) {
					// Avoid blocking the UI thread decoding images on pages passed at speed.
					const fast = Math.abs(this.scrollY - oldY) > this.height * 0.22;
					if (this.pdfScrollResume !== null)
						window.clearTimeout(this.pdfScrollResume);
					this.pdfScrollResume = fast ? window.setTimeout(() => {
						this.pdfScrollResume = null;
						if (this.file && this.file.isValid())
							this.paint();
					}, 90) : null;
					this._paint();
					this.onUpdateOverlay();
				}
			});
		};

		"""
    source = source[:start] + schedule + block.replace(paint, 'this.queuePdfScrollPaint();') + source[end:]
    close = source.index('this.close = function()', start)
    pos = source.index('if (!this.file || !this.file.isValid())', close)
    source = source[:pos] + """if (this.pdfScrollFrame !== null) {
				window.cancelAnimationFrame(this.pdfScrollFrame);
				this.pdfScrollFrame = null;
			}
			if (this.pdfScrollResume !== null)
				window.clearTimeout(this.pdfScrollResume);
			this.pdfScrollResume = null;
			this.pdfPaintedY = undefined;
			this.pdfScrollUntil = 0;
			""" + source[pos:]
    anchor = 'let isStretchPaint = this.isStretchPaint();'
    loop = source.index(anchor, close)
    draw = source.index('let needNewPage = this.isClearPages', loop)
    source = source[:loop] + 'this.pdfPaintedY = this.scrollY;\n\t\t\t' + source[loop:draw] + """// Transient placeholder only. Never add it to the page or print cache.
				if (this.pdfScrollResume != null && !page.Image && !this.isClearPages &&
					!this.file.pages[i].isRecognized && !this.isLandscapePage(i) && !this.Api.watermarkDraw) {
					ctx.save();
					const bg = this.Api.getPageBackgroundColor();
					ctx.fillStyle = 'rgb(' + bg.R + ',' + bg.G + ',' + bg.B + ')';
					ctx.fillRect(x, y, w, h);
					ctx.fillStyle = '#858585';
					ctx.textAlign = 'center';
					ctx.font = (16 * AscCommon.AscBrowser.retinaPixelRatio) + 'px sans-serif';
					ctx.fillText(String(i + 1), x + w / 2, y + h / 2);
					ctx.restore();
					continue;
				}

				""" + source[draw:]
    timer = source.rindex('if (oThis.thumbnails)', 0, start)
    stop = source.index('oThis.checkPagesText();', timer)
    background = source[timer:stop]
    condition = 'if (!isViewerTask && !oThis.Api.WordControl.NoneRepaintPages)'
    if condition not in background or 'oThis.thumbnails.checkTasks' not in background:
        raise ValueError('Unexpected PDF background tasks')
    return source[:timer] + """// Leave time for input. Explicit find/select-all must still finish.
			let scrolling = performance.now() < oThis.pdfScrollUntil;
			""" + background.replace('if (oThis.thumbnails)', 'if (oThis.thumbnails && !scrolling)').replace(
        condition, 'if ((!scrolling || oThis.isFullTextMessage) && !isViewerTask && !oThis.Api.WordControl.NoneRepaintPages)'
    ) + source[stop:]


def apply(path):
    original = path.read_bytes()
    updated = optimize(original.decode('utf-8').replace('\r\n', '\n'))
    if b'\r\n' in original:
        updated = updated.replace('\n', '\r\n')
    path.write_bytes(updated.encode('utf-8'))


if __name__ == '__main__':
    apply(Path(sys.argv[1]))
