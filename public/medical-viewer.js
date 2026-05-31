class MedicalImageViewer {
    constructor(canvasId, containerId) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.container = document.getElementById(containerId);

        this.imageData = null;
        this.originalData = null;
        this.width = 0;
        this.height = 0;

        this.windowCenter = 2048;
        this.windowWidth = 4096;
        this.minWindowWidth = 128;
        this.maxWindowWidth = 4096;

        this.zoom = 1;
        this.offsetX = 0;
        this.offsetY = 0;

        this.isDragging = false;
        this.isWindowing = false;
        this.lastX = 0;
        this.lastY = 0;
        this.startX = 0;
        this.startY = 0;

        this.overlays = {
            rulers: [],
            annotations: [],
            layerBoundaries: []
        };

        this.init();
    }

    init() {
        this.setupEventListeners();
        this.setupUI();
        this.clear();
    }

    setupEventListeners() {
        this.canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
        this.canvas.addEventListener('mousemove', (e) => this.onMouseMove(e));
        this.canvas.addEventListener('mouseup', (e) => this.onMouseUp(e));
        this.canvas.addEventListener('mouseleave', (e) => this.onMouseUp(e));
        this.canvas.addEventListener('wheel', (e) => this.onWheel(e));
        this.canvas.addEventListener('dblclick', (e) => this.onDoubleClick(e));
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    setupUI() {
        const controls = document.createElement('div');
        controls.className = 'medical-viewer-controls';
        controls.innerHTML = `
            <div class="control-group">
                <label>窗宽 (WW):</label>
                <input type="range" id="wwSlider" min="128" max="4096" value="4096">
                <span id="wwValue">4096</span>
            </div>
            <div class="control-group">
                <label>窗位 (WL):</label>
                <input type="range" id="wlSlider" min="0" max="4096" value="2048">
                <span id="wlValue">2048</span>
            </div>
            <div class="control-group">
                <label>缩放:</label>
                <button id="zoomInBtn">+</button>
                <button id="zoomOutBtn">-</button>
                <button id="zoomResetBtn">重置</button>
            </div>
            <div class="control-group">
                <label>预设:</label>
                <select id="windowPreset">
                    <option value="full">全范围</option>
                    <option value="soft">软组织</option>
                    <option value="retina">视网膜</option>
                    <option value="choroid">脉络膜</option>
                </select>
            </div>
            <div class="control-group">
                <button id="invertBtn">反色</button>
                <button id="saveBtn">保存图像</button>
            </div>
            <div class="info-panel" id="imageInfo">
                <div>位置: <span id="pixelPos">-</span></div>
                <div>像素值: <span id="pixelValue">-</span></div>
                <div>尺寸: <span id="imageSize">-</span></div>
            </div>
        `;

        this.container.appendChild(controls);

        document.getElementById('wwSlider').addEventListener('input', (e) => {
            this.windowWidth = parseInt(e.target.value);
            document.getElementById('wwValue').textContent = this.windowWidth;
            this.render();
        });

        document.getElementById('wlSlider').addEventListener('input', (e) => {
            this.windowCenter = parseInt(e.target.value);
            document.getElementById('wlValue').textContent = this.windowCenter;
            this.render();
        });

        document.getElementById('zoomInBtn').addEventListener('click', () => {
            this.zoom = Math.min(this.zoom * 1.2, 10);
            this.render();
        });

        document.getElementById('zoomOutBtn').addEventListener('click', () => {
            this.zoom = Math.max(this.zoom / 1.2, 0.1);
            this.render();
        });

        document.getElementById('zoomResetBtn').addEventListener('click', () => {
            this.resetView();
        });

        document.getElementById('windowPreset').addEventListener('change', (e) => {
            this.applyWindowPreset(e.target.value);
        });

        document.getElementById('invertBtn').addEventListener('click', () => {
            this.invertColors();
        });

        document.getElementById('saveBtn').addEventListener('click', () => {
            this.saveImage();
        });
    }

    loadImage(data, width, height) {
        this.originalData = new Float32Array(data);
        this.width = width;
        this.height = height;

        this.imageData = this.ctx.createImageData(width, height);
        this.render();

        document.getElementById('imageSize').textContent = `${width} x ${height}`;
    }

    render() {
        if (!this.originalData) return;

        const data = this.imageData.data;
        const halfWidth = this.windowWidth / 2;
        const minValue = this.windowCenter - halfWidth;
        const maxValue = this.windowCenter + halfWidth;

        for (let i = 0; i < this.originalData.length; i++) {
            const value = (this.originalData[i] * 4095);
            let normalized = (value - minValue) / (maxValue - minValue);
            normalized = Math.max(0, Math.min(1, normalized));

            let gray = Math.floor(normalized * 255);
            if (this.inverted) gray = 255 - gray;

            const idx = i * 4;
            data[idx] = gray;
            data[idx + 1] = gray;
            data[idx + 2] = gray;
            data[idx + 3] = 255;
        }

        this.ctx.putImageData(this.imageData, 0, 0);
        this.drawOverlays();
    }

    drawOverlays() {
        this.ctx.save();

        if (this.zoom !== 1 || this.offsetX !== 0 || this.offsetY !== 0) {
            const imageData = this.ctx.getImageData(0, 0, this.width, this.height);

            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            this.ctx.putImageData(imageData, 0, 0);

            this.ctx.save();
            this.ctx.scale(this.zoom, this.zoom);
            this.ctx.translate(-this.offsetX, -this.offsetY);

            this.ctx.globalAlpha = 0.1;
            this.ctx.fillStyle = 'black';
            this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            this.ctx.restore();

            this.ctx.drawImage(this.canvas,
                -this.offsetX * this.zoom,
                -this.offsetY * this.zoom,
                this.width * this.zoom,
                this.height * this.zoom
            );
        }

        if (this.overlays.layerBoundaries.length > 0) {
            this.ctx.strokeStyle = '#00ff00';
            this.ctx.lineWidth = 1;

            for (const boundary of this.overlays.layerBoundaries) {
                this.ctx.beginPath();
                for (let x = 0; x < boundary.points.length - 1; x++) {
                    const p1 = boundary.points[x];
                    const p2 = boundary.points[x + 1];
                    this.ctx.moveTo(p1.x, p1.y);
                    this.ctx.lineTo(p2.x, p2.y);
                }
                this.ctx.stroke();

                if (boundary.label) {
                    this.ctx.fillStyle = '#00ff00';
                    this.ctx.font = '10px Arial';
                    this.ctx.fillText(boundary.label, 5, boundary.points[0].y);
                }
            }
        }

        if (this.overlays.rulers.length > 0) {
            this.ctx.strokeStyle = '#ffff00';
            this.ctx.lineWidth = 2;

            for (const ruler of this.overlays.rulers) {
                this.ctx.beginPath();
                this.ctx.moveTo(ruler.startX, ruler.startY);
                this.ctx.lineTo(ruler.endX, ruler.endY);
                this.ctx.stroke();

                const midX = (ruler.startX + ruler.endX) / 2;
                const midY = (ruler.startY + ruler.endY) / 2;
                const distance = Math.sqrt(
                    Math.pow(ruler.endX - ruler.startX, 2) +
                    Math.pow(ruler.endY - ruler.startY, 2)
                );

                this.ctx.fillStyle = '#ffff00';
                this.ctx.font = '12px Arial';
                this.ctx.fillText(`${(distance * 0.0039).toFixed(2)} mm`, midX + 5, midY);
            }
        }

        this.ctx.restore();
    }

    addRuler(startX, startY, endX, endY) {
        this.overlays.rulers.push({ startX, startY, endX, endY });
        this.render();
    }

    addLayerBoundary(points, label) {
        this.overlays.layerBoundaries.push({ points, label });
        this.render();
    }

    clearOverlays() {
        this.overlays.rulers = [];
        this.overlays.layerBoundaries = [];
        this.render();
    }

    onMouseDown(e) {
        const rect = this.canvas.getBoundingClientRect();
        this.lastX = e.clientX - rect.left;
        this.lastY = e.clientY - rect.top;
        this.startX = this.lastX;
        this.startY = this.lastY;

        if (e.button === 0) {
            if (e.shiftKey) {
                this.isDragging = true;
            } else {
                this.isWindowing = true;
            }
        }
    }

    onMouseMove(e) {
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        this.updatePixelInfo(x, y);

        if (this.isWindowing) {
            const dx = x - this.lastX;
            const dy = y - this.lastY;

            this.windowWidth = Math.max(
                this.minWindowWidth,
                Math.min(this.maxWindowWidth, this.windowWidth + dx * 4)
            );
            this.windowCenter = Math.max(
                0,
                Math.min(4096, this.windowCenter - dy * 4)
            );

            document.getElementById('wwSlider').value = this.windowWidth;
            document.getElementById('wwValue').textContent = this.windowWidth;
            document.getElementById('wlSlider').value = this.windowCenter;
            document.getElementById('wlValue').textContent = this.windowCenter;

            this.render();
        } else if (this.isDragging) {
            this.offsetX += (x - this.lastX) / this.zoom;
            this.offsetY += (y - this.lastY) / this.zoom;
            this.render();
        }

        this.lastX = x;
        this.lastY = y;
    }

    onMouseUp(e) {
        if (this.isDragging && Math.abs(this.startX - this.lastX) > 20) {
            this.addRuler(this.startX, this.startY, this.lastX, this.lastY);
        }

        this.isDragging = false;
        this.isWindowing = false;
    }

    onWheel(e) {
        e.preventDefault();
        const delta = e.deltaY > 0 ? 0.9 : 1.1;
        this.zoom = Math.max(0.1, Math.min(10, this.zoom * delta));
        this.render();
    }

    onDoubleClick(e) {
        this.resetView();
    }

    resetView() {
        this.zoom = 1;
        this.offsetX = 0;
        this.offsetY = 0;
        this.render();
    }

    updatePixelInfo(x, y) {
        if (!this.originalData) return;

        const imgX = Math.floor(x / this.zoom + this.offsetX);
        const imgY = Math.floor(y / this.zoom + this.offsetY);

        if (imgX >= 0 && imgX < this.width && imgY >= 0 && imgY < this.height) {
            const idx = imgY * this.width + imgX;
            const value = Math.floor(this.originalData[idx] * 4095);

            document.getElementById('pixelPos').textContent = `(${imgX}, ${imgY})`;
            document.getElementById('pixelValue').textContent = value;
        }
    }

    applyWindowPreset(preset) {
        const presets = {
            full: { center: 2048, width: 4096 },
            soft: { center: 1500, width: 2000 },
            retina: { center: 2500, width: 3000 },
            choroid: { center: 1000, width: 1500 }
        };

        if (presets[preset]) {
            this.windowCenter = presets[preset].center;
            this.windowWidth = presets[preset].width;

            document.getElementById('wwSlider').value = this.windowWidth;
            document.getElementById('wwValue').textContent = this.windowWidth;
            document.getElementById('wlSlider').value = this.windowCenter;
            document.getElementById('wlValue').textContent = this.windowCenter;

            this.render();
        }
    }

    invertColors() {
        this.inverted = !this.inverted;
        this.render();
    }

    saveImage() {
        const link = document.createElement('a');
        link.download = `oct_bscan_${Date.now()}.png`;
        link.href = this.canvas.toDataURL('image/png');
        link.click();
    }

    clear() {
        this.ctx.fillStyle = '#000';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }

    getCurrentSettings() {
        return {
            windowCenter: this.windowCenter,
            windowWidth: this.windowWidth,
            zoom: this.zoom,
            offsetX: this.offsetX,
            offsetY: this.offsetY,
            inverted: this.inverted || false
        };
    }

    applySettings(settings) {
        Object.assign(this, settings);
        this.render();
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MedicalImageViewer };
}
