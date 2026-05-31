class OCTSimulator {
    constructor() {
        this.params = {
            bandwidth: 80,
            axialResolution: 5,
            scanSpeed: 20000,
            noiseLevel: 0.3,
            scatteringCoeff: 0.8
        };
        
        this.isScanning = false;
        this.isPaused = false;
        this.aScanCount = 0;
        this.bScanData = [];
        this.segmentationData = [];
        this.currentScanX = 0;
        this.animationId = null;
        this.lastScanTime = 0;
        
        this.gpuAccelerator = new GPUAccelerator();
        this.medicalViewer = null;
        
        this.octFramework = new OCTImagingFramework({
            scanDepth: 2.0,
            aScanPoints: 256,
            spectralPoints: 512,
            scatteringCoeff: 0.8,
            multipleScatteringOrder: 3
        });
        
        this.retinaLayers = this.octFramework.retinaModel.layers;
        this.initCanvases();
        this.initControls();
        this.updateResolutionDisplay();
        this.updateGPUStatus();
        this.drawInitialRetina();
        this.loadSnapshots();
        this.loadDICOMFiles();
    }

    initCanvases() {
        this.retinaCanvas = document.getElementById('retinaCanvas');
        this.retinaCtx = this.retinaCanvas.getContext('2d');
        
        this.aScanCanvas = document.getElementById('aScanCanvas');
        this.aScanCtx = this.aScanCanvas.getContext('2d');
        
        this.bScanCanvas = document.getElementById('bScanCanvas');
        this.bScanCtx = this.bScanCanvas.getContext('2d');
        
        this.interferenceCanvas = document.getElementById('interferenceCanvas');
        this.interferenceCtx = this.interferenceCanvas.getContext('2d');
        
        this.bScanData = new Array(this.bScanCanvas.width).fill(null).map(() => 
            new Array(this.bScanCanvas.height).fill(0)
        );
        
        this.segmentationData = new Array(this.bScanCanvas.width).fill(null);
    }

    initControls() {
        const bandwidthSlider = document.getElementById('bandwidth');
        const axialResolutionSlider = document.getElementById('axialResolution');
        const scanSpeedSlider = document.getElementById('scanSpeed');
        const noiseLevelSlider = document.getElementById('noiseLevel');
        const scatteringCoeffSlider = document.getElementById('scatteringCoeff');
        const gpuCheckbox = document.getElementById('gpuAcceleration');

        bandwidthSlider.addEventListener('input', (e) => {
            this.params.bandwidth = parseFloat(e.target.value);
            document.getElementById('bandwidthValue').textContent = this.params.bandwidth;
            this.updateResolutionDisplay();
        });

        axialResolutionSlider.addEventListener('input', (e) => {
            this.params.axialResolution = parseFloat(e.target.value);
            document.getElementById('axialResolutionValue').textContent = this.params.axialResolution;
            this.updateResolutionDisplay();
        });

        scanSpeedSlider.addEventListener('input', (e) => {
            this.params.scanSpeed = parseInt(e.target.value);
            document.getElementById('scanSpeedValue').textContent = this.params.scanSpeed;
        });

        noiseLevelSlider.addEventListener('input', (e) => {
            this.params.noiseLevel = parseFloat(e.target.value);
            document.getElementById('noiseLevelValue').textContent = this.params.noiseLevel.toFixed(2);
        });

        scatteringCoeffSlider.addEventListener('input', (e) => {
            this.params.scatteringCoeff = parseFloat(e.target.value);
            document.getElementById('scatteringCoeffValue').textContent = this.params.scatteringCoeff;
            this.octFramework.config.scatteringCoeff = this.params.scatteringCoeff;
            this.updatePenetrationDepth();
        });

        gpuCheckbox.addEventListener('change', (e) => {
            this.useGPU = e.target.checked;
        });

        document.getElementById('startBtn').addEventListener('click', () => this.startScanning());
        document.getElementById('pauseBtn').addEventListener('click', () => this.togglePause());
        document.getElementById('snapshotBtn').addEventListener('click', () => this.saveSnapshot());
        document.getElementById('saveParamsBtn').addEventListener('click', () => this.saveParams());
        document.getElementById('dicomBtn').addEventListener('click', () => this.toggleDICOMSection());
        document.getElementById('viewerBtn').addEventListener('click', () => this.openMedicalViewer());
        
        document.getElementById('refreshDicomBtn').addEventListener('click', () => this.loadDICOMFiles());
        document.getElementById('startPacsBtn').addEventListener('click', () => this.startPACS());
        document.getElementById('stopPacsBtn').addEventListener('click', () => this.stopPACS());
    }

    updateResolutionDisplay() {
        const theoretical = this.octFramework.interferenceModule.calculateTheoreticalResolution(this.params.bandwidth);
        const effective = this.octFramework.interferenceModule.calculateEffectiveResolution(
            this.params.bandwidth, 
            this.params.axialResolution
        );
        document.getElementById('theoreticalResolution').textContent = theoretical.toFixed(2);
        document.getElementById('effectiveResolution').textContent = effective.toFixed(2);
    }

    updatePenetrationDepth() {
        const penetrationDepth = this.octFramework.scatteringModule.calculatePenetrationDepth();
        document.getElementById('penetrationDepth').textContent = penetrationDepth.toFixed(2);
    }

    updateGPUStatus() {
        const status = this.gpuAccelerator.getStatus();
        document.getElementById('gpuSupported').textContent = status.supported ? '是' : '否';
        document.getElementById('gpuEnabled').textContent = status.enabled ? '是' : '否';
        document.getElementById('gpuStatus').textContent = status.supported ? 
            (status.enabled ? '已启用' : '已禁用') : '不支持';
        
        if (status.info) {
            document.getElementById('gpuAccelFactor').textContent = '检测中...';
        }
    }

    drawInitialRetina() {
        const ctx = this.retinaCtx;
        const w = this.retinaCanvas.width;
        const h = this.retinaCanvas.height;
        
        ctx.fillStyle = '#0a0a1a';
        ctx.fillRect(0, 0, w, h);
        
        this.drawRetinaLayers(ctx, w, h);
        this.drawScanLine(ctx, w, h, 0);
    }

    drawRetinaLayers(ctx, w, h) {
        const centerY = h * 0.3;
        
        for (let i = 0; i < this.retinaLayers.length; i++) {
            const layer = this.retinaLayers[i];
            const y = centerY + layer.y * h * 0.6;
            const thickness = layer.thickness * h * 0.6;
            
            const gradient = ctx.createLinearGradient(0, y, 0, y + thickness);
            gradient.addColorStop(0, layer.color + '80');
            gradient.addColorStop(0.5, layer.color + '40');
            gradient.addColorStop(1, layer.color + '20');
            
            ctx.fillStyle = gradient;
            ctx.fillRect(0, y, w, thickness);
            
            ctx.strokeStyle = layer.color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
            
            if (i === 0 || i % 3 === 0) {
                ctx.fillStyle = layer.color;
                ctx.font = '10px Arial';
                ctx.fillText(layer.id, 5, y + thickness / 2);
            }
        }
    }

    drawScanLine(ctx, w, h, x) {
        ctx.strokeStyle = '#00ff00';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
        ctx.setLineDash([]);
        
        ctx.fillStyle = '#00ff00';
        ctx.beginPath();
        ctx.arc(x, h * 0.1, 5, 0, Math.PI * 2);
        ctx.fill();
    }

    scan(timestamp) {
        if (!this.isScanning || this.isPaused) return;
        
        const scanInterval = 1000 / (this.params.scanSpeed / 100);
        
        if (timestamp - this.lastScanTime >= scanInterval) {
            const scanResult = this.octFramework.simulateAScan(
                this.currentScanX / this.retinaCanvas.width,
                this.params
            );
            
            const aScan = scanResult.processed;
            this.segmentationData[this.currentScanX] = scanResult.segmentation;
            
            this.drawAScan(aScan);
            this.updateBScan(aScan, this.currentScanX);
            
            const interference = this.generateInterferenceVisualization(scanResult);
            this.drawInterferenceSignal(interference);
            
            const ctx = this.retinaCtx;
            const w = this.retinaCanvas.width;
            const h = this.retinaCanvas.height;
            
            ctx.fillStyle = '#0a0a1a';
            ctx.fillRect(0, 0, w, h);
            this.drawRetinaLayers(ctx, w, h);
            this.drawScanLine(ctx, w, h, this.currentScanX);
            
            this.aScanCount++;
            document.getElementById('aScanCount').textContent = this.aScanCount;
            
            this.currentScanX++;
            if (this.currentScanX >= w) {
                this.currentScanX = 0;
                this.bScanData = new Array(w).fill(null).map(() => new Array(h).fill(0));
                this.segmentationData = new Array(w).fill(null);
            }
            
            this.lastScanTime = timestamp;
        }
        
        this.animationId = requestAnimationFrame((t) => this.scan(t));
    }

    generateInterferenceVisualization(scanResult) {
        const points = 512;
        const interference = new Array(points).fill(0);
        const centerWavelength = 840;
        const bandwidth = this.params.bandwidth;
        
        for (let i = 0; i < points; i++) {
            const wavelength = centerWavelength + (i / points - 0.5) * bandwidth * 2;
            const k = 2 * Math.PI / wavelength;
            let signal = 0;
            
            for (let j = 0; j < Math.min(64, scanResult.processed.length); j++) {
                const depth = j / scanResult.processed.length * this.octFramework.config.scanDepth;
                signal += scanResult.processed[j] * Math.cos(2 * k * depth * 1000);
            }
            
            interference[i] = signal / 64;
        }
        
        return interference;
    }

    drawAScan(aScan) {
        const ctx = this.aScanCtx;
        const w = this.aScanCanvas.width;
        const h = this.aScanCanvas.height;
        
        ctx.fillStyle = '#0a0a1a';
        ctx.fillRect(0, 0, w, h);
        
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 1;
        for (let i = 0; i <= 4; i++) {
            const y = (h / 4) * i;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
        }
        
        ctx.strokeStyle = '#00d4ff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        
        for (let i = 0; i < aScan.length; i++) {
            const x = (i / aScan.length) * w;
            const y = h - aScan[i] * h * 0.9 - h * 0.05;
            
            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        
        ctx.stroke();
        
        const gradient = ctx.createLinearGradient(0, h * 0.05, 0, h);
        gradient.addColorStop(0, 'rgba(0, 212, 255, 0.3)');
        gradient.addColorStop(1, 'rgba(0, 212, 255, 0)');
        
        ctx.fillStyle = gradient;
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fill();
        
        ctx.fillStyle = '#888';
        ctx.font = '10px Arial';
        ctx.fillText('深度 (mm)', w - 60, h - 5);
        ctx.fillText('强度', 5, 15);
    }

    updateBScan(aScan, x) {
        const h = this.bScanCanvas.height;
        
        for (let y = 0; y < h; y++) {
            const aScanIndex = Math.floor((y / h) * aScan.length);
            const intensity = aScan[aScanIndex] || 0;
            this.bScanData[x][y] = intensity;
        }
        
        this.drawBScan();
    }

    drawBScan() {
        const ctx = this.bScanCtx;
        const w = this.bScanCanvas.width;
        const h = this.bScanCanvas.height;
        
        const imageData = ctx.createImageData(w, h);
        const data = imageData.data;
        
        for (let x = 0; x < w; x++) {
            for (let y = 0; y < h; y++) {
                const intensity = this.bScanData[x] ? this.bScanData[x][y] : 0;
                const idx = (y * w + x) * 4;
                
                const colormap = this.getHeatMapColor(intensity);
                data[idx] = colormap.r;
                data[idx + 1] = colormap.g;
                data[idx + 2] = colormap.b;
                data[idx + 3] = 255;
            }
        }
        
        ctx.putImageData(imageData, 0, 0);
        
        ctx.fillStyle = '#888';
        ctx.font = '10px Arial';
        ctx.fillText('B-scan 横截面', 5, 15);
        ctx.fillText('深度', 5, h - 5);
    }

    getHeatMapColor(value) {
        const v = Math.max(0, Math.min(1, value));
        
        if (v < 0.25) {
            const t = v / 0.25;
            return { r: 0, g: Math.floor(50 * t), b: Math.floor(100 + 155 * t) };
        } else if (v < 0.5) {
            const t = (v - 0.25) / 0.25;
            return { r: 0, g: Math.floor(50 + 205 * t), b: Math.floor(255 - 100 * t) };
        } else if (v < 0.75) {
            const t = (v - 0.5) / 0.25;
            return { r: Math.floor(255 * t), g: 255, b: Math.floor(155 - 155 * t) };
        } else {
            const t = (v - 0.75) / 0.25;
            return { r: 255, g: Math.floor(255 - 100 * t), b: 0 };
        }
    }

    drawInterferenceSignal(interference) {
        const ctx = this.interferenceCtx;
        const w = this.interferenceCanvas.width;
        const h = this.interferenceCanvas.height;
        
        ctx.fillStyle = '#0a0a1a';
        ctx.fillRect(0, 0, w, h);
        
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();
        
        ctx.strokeStyle = '#7b2cbf';
        ctx.lineWidth = 1;
        ctx.beginPath();
        
        const centerY = h / 2;
        const amplitude = h * 0.4;
        
        for (let i = 0; i < interference.length; i++) {
            const x = (i / interference.length) * w;
            const y = centerY - interference[i] * amplitude;
            
            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        
        ctx.stroke();
        
        ctx.fillStyle = '#888';
        ctx.font = '10px Arial';
        ctx.fillText('干涉信号', 5, 15);
        ctx.fillText('时间/深度', w - 60, h - 5);
    }

    startScanning() {
        if (this.isScanning && !this.isPaused) return;
        
        this.isScanning = true;
        this.isPaused = false;
        this.currentScanX = 0;
        this.aScanCount = 0;
        
        const w = this.retinaCanvas.width;
        this.bScanData = new Array(w).fill(null).map(() => 
            new Array(this.bScanCanvas.height).fill(0)
        );
        this.segmentationData = new Array(w).fill(null);
        
        this.updateStatus('扫描中', 'status-scanning');
        document.getElementById('startBtn').disabled = true;
        document.getElementById('pauseBtn').textContent = '暂停';
        
        this.animationId = requestAnimationFrame((t) => this.scan(t));
    }

    togglePause() {
        if (!this.isScanning) return;
        
        this.isPaused = !this.isPaused;
        
        if (this.isPaused) {
            this.updateStatus('已暂停', 'status-paused');
            document.getElementById('pauseBtn').textContent = '继续';
            if (this.animationId) {
                cancelAnimationFrame(this.animationId);
            }
        } else {
            this.updateStatus('扫描中', 'status-scanning');
            document.getElementById('pauseBtn').textContent = '暂停';
            this.animationId = requestAnimationFrame((t) => this.scan(t));
        }
    }

    updateStatus(text, className) {
        const statusEl = document.getElementById('status');
        statusEl.textContent = text;
        statusEl.className = className;
    }

    async saveSnapshot() {
        const bScanDataUrl = this.bScanCanvas.toDataURL('image/png');
        
        const validSegmentations = this.segmentationData.filter(s => s !== null);
        const avgSegmentation = this.octFramework.segmentationModule.averageSegmentations(validSegmentations);
        
        const thicknessMap = this.octFramework.segmentationModule.generateThicknessMap(
            this.segmentationData,
            this.bScanCanvas.width
        );
        
        const structuredData = this.octFramework.storageModule.createBScanStructuredData(
            this.bScanData,
            avgSegmentation,
            thicknessMap,
            this.params
        );
        
        const centerX = Math.floor(this.bScanCanvas.width / 2);
        const centerSeg = this.segmentationData[centerX];
        
        try {
            const response = await fetch('/api/snapshots', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    image_data: bScanDataUrl,
                    scan_type: 'B-scan',
                    segmentation_data: JSON.stringify(centerSeg),
                    structured_data: structuredData,
                    ...this.params
                })
            });
            
            const result = await response.json();
            if (result.id) {
                this.showNotification('快照保存成功！包含层厚结构化数据');
                this.loadSnapshots();
            }
        } catch (error) {
            console.error('Error saving snapshot:', error);
            this.showNotification('保存失败', 'error');
        }
    }

    async saveParams() {
        try {
            const response = await fetch('/api/params', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(this.params)
            });
            
            const result = await response.json();
            if (result.id) {
                this.showNotification('参数保存成功！');
            }
        } catch (error) {
            console.error('Error saving params:', error);
            this.showNotification('保存失败', 'error');
        }
    }

    async loadSnapshots() {
        try {
            const response = await fetch('/api/snapshots');
            const snapshots = await response.json();
            this.renderSnapshots(snapshots);
        } catch (error) {
            console.error('Error loading snapshots:', error);
        }
    }

    renderSnapshots(snapshots) {
        const container = document.getElementById('snapshotsContainer');
        container.innerHTML = '';
        
        if (snapshots.length === 0) {
            container.innerHTML = '<p style="color: #888;">暂无保存的快照</p>';
            return;
        }
        
        snapshots.forEach(snapshot => {
            const div = document.createElement('div');
            div.className = 'snapshot-item';
            
            const date = new Date(snapshot.created_at).toLocaleString('zh-CN');
            let segmentationHtml = '';
            
            if (snapshot.layer_thickness && snapshot.layer_thickness.length > 0) {
                segmentationHtml = '<div style="margin-top: 8px; font-size: 10px;">';
                segmentationHtml += '<p style="color: #00d4ff; margin-bottom: 4px;"><strong>结构化层厚:</strong></p>';
                snapshot.layer_thickness.slice(0, 4).forEach(layer => {
                    segmentationHtml += `<p>${layer.layer_name}: ${layer.thickness_mean?.toFixed(1) || '?'} μm ` +
                        `<span style="color: #666;">(C=${(layer.confidence * 100).toFixed(0)}%)</span></p>`;
                });
                if (snapshot.layer_thickness.length > 4) {
                    segmentationHtml += `<p>...共${snapshot.layer_thickness.length}层</p>`;
                }
                segmentationHtml += '</div>';
            } else if (snapshot.segmentation_data) {
                try {
                    const layers = JSON.parse(snapshot.segmentation_data);
                    if (layers.layers && layers.layers.length > 0) {
                        segmentationHtml = '<div style="margin-top: 8px; font-size: 10px;">';
                        segmentationHtml += '<p style="color: #00d4ff; margin-bottom: 4px;"><strong>层厚数据:</strong></p>';
                        layers.layers.slice(0, 3).forEach(layer => {
                            segmentationHtml += `<p>${layer.layerName}: ${layer.thicknessUm.toFixed(1)} μm</p>`;
                        });
                        if (layers.layers.length > 3) {
                            segmentationHtml += `<p>...共${layers.layers.length}层</p>`;
                        }
                        segmentationHtml += '</div>';
                    }
                } catch (e) {
                }
            }
            
            div.innerHTML = `
                <button class="delete-snapshot" data-id="${snapshot.id}">×</button>
                <img src="${snapshot.image_data}" alt="B-scan snapshot">
                <div class="snapshot-info">
                    <p><strong>${date}</strong></p>
                    <p>带宽: ${snapshot.bandwidth || '?'} nm</p>
                    <p>分辨率: ${snapshot.axial_resolution || '?'} μm</p>
                    ${segmentationHtml}
                </div>
            `;
            
            container.appendChild(div);
        });
        
        container.querySelectorAll('.delete-snapshot').forEach(btn => {
            btn.addEventListener('click', (e) => this.deleteSnapshot(e.target.dataset.id));
        });
    }

    async deleteSnapshot(id) {
        try {
            await fetch(`/api/snapshots/${id}`, { method: 'DELETE' });
            this.loadSnapshots();
            this.showNotification('快照已删除');
        } catch (error) {
            console.error('Error deleting snapshot:', error);
        }
    }

    showNotification(message, type = 'success') {
        const notification = document.createElement('div');
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 15px 25px;
            background: ${type === 'success' ? '#00b894' : '#d63031'};
            color: white;
            border-radius: 8px;
            z-index: 1000;
            animation: slideIn 0.3s ease;
        `;
        notification.textContent = message;
        
        document.body.appendChild(notification);
        
        setTimeout(() => {
            notification.style.animation = 'slideOut 0.3s ease';
            setTimeout(() => notification.remove(), 300);
        }, 2500);
    }

    toggleDICOMSection() {
        const section = document.getElementById('dicomSection');
        section.classList.toggle('hidden');
        if (!section.classList.contains('hidden')) {
            this.loadDICOMFiles();
        }
    }

    async loadDICOMFiles() {
        try {
            const response = await fetch('/api/dicom/files');
            const files = await response.json();
            this.renderDICOMFiles(files);
            this.updatePACSStatus();
        } catch (error) {
            console.error('Error loading DICOM files:', error);
        }
    }

    renderDICOMFiles(files) {
        const container = document.getElementById('dicomList');
        
        if (files.length === 0) {
            container.innerHTML = '<p style="color: #888;">暂无DICOM文件</p>';
            return;
        }
        
        container.innerHTML = files.map(file => `
            <div class="dicom-item">
                <h4>${file.filename}</h4>
                <p>大小: ${(file.size / 1024).toFixed(2)} KB</p>
                <p>创建: ${new Date(file.created).toLocaleString('zh-CN')}</p>
                <div class="dicom-actions">
                    <button class="btn btn-info" onclick="octSimulator.viewDICOM('${file.filename}')">查看</button>
                    <button class="btn btn-primary" onclick="octSimulator.downloadDICOM('${file.filename}')">下载</button>
                    <button class="btn btn-danger" onclick="octSimulator.deleteDICOM('${file.filename}')">删除</button>
                </div>
            </div>
        `).join('');
    }

    async exportDICOM() {
        const validSegmentations = this.segmentationData.filter(s => s !== null);
        const avgSegmentation = this.octFramework.segmentationModule.averageSegmentations(validSegmentations);
        
        try {
            const response = await fetch('/api/dicom/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    bScanData: this.bScanData,
                    params: {
                        ...this.params,
                        centerWavelength: 840,
                        scanDepth: this.octFramework.config.scanDepth,
                        scatteringCoeff: this.octFramework.config.scatteringCoeff,
                        multipleScatteringOrder: this.octFramework.config.multipleScatteringOrder
                    },
                    segmentation: avgSegmentation
                })
            });
            
            const result = await response.json();
            if (result.path) {
                this.showNotification('DICOM文件生成成功！');
                this.loadDICOMFiles();
            }
        } catch (error) {
            console.error('Error generating DICOM:', error);
            this.showNotification('生成DICOM失败', 'error');
        }
    }

    async viewDICOM(filename) {
        try {
            const response = await fetch(`/api/dicom/${filename}`);
            const data = await response.json();
            
            this.openMedicalViewer();
            
            if (this.medicalViewer && data.image && data.image.rows && data.image.columns) {
                const pixelData = new Float32Array(data.image.rows * data.image.columns);
                for (let i = 0; i < pixelData.length; i++) {
                    pixelData[i] = (data.image.pixelData?.[i] || 0) / 4095;
                }
                this.medicalViewer.loadImage(pixelData, data.image.rows, data.image.columns);
            }
        } catch (error) {
            console.error('Error viewing DICOM:', error);
        }
    }

    downloadDICOM(filename) {
        window.open(`/api/dicom/${filename}/download`, '_blank');
    }

    async deleteDICOM(filename) {
        try {
            await fetch(`/api/dicom/${filename}`, { method: 'DELETE' });
            this.loadDICOMFiles();
            this.showNotification('DICOM文件已删除');
        } catch (error) {
            console.error('Error deleting DICOM:', error);
        }
    }

    async startPACS() {
        try {
            const response = await fetch('/api/pacs/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            });
            const result = await response.json();
            this.showNotification(result.success ? 'PACS服务器已启动' : 'PACS服务器启动失败');
            this.updatePACSStatus();
        } catch (error) {
            console.error('Error starting PACS:', error);
        }
    }

    async stopPACS() {
        try {
            await fetch('/api/pacs/stop', { method: 'POST' });
            this.showNotification('PACS服务器已停止');
            this.updatePACSStatus();
        } catch (error) {
            console.error('Error stopping PACS:', error);
        }
    }

    async updatePACSStatus() {
        try {
            const response = await fetch('/api/pacs/status');
            const status = await response.json();
            document.getElementById('pacsStatus').innerHTML = `
                <p>AE标题: ${status.aeTitle}</p>
                <p>端口: ${status.port}</p>
                <p>状态: <span class="${status.isRunning ? 'running' : 'stopped'}">${status.isRunning ? '运行中' : '已停止'}</span></p>
                <p>存储文件数: ${status.fileCount}</p>
            `;
        } catch (error) {
            console.error('Error getting PACS status:', error);
        }
    }

    openMedicalViewer() {
        const modal = document.getElementById('viewerModal');
        modal.classList.remove('hidden');
        
        if (!this.medicalViewer) {
            this.medicalViewer = new MedicalImageViewer('medicalViewerCanvas', 'viewerControls');
        }
        
        const flatData = [];
        const height = this.bScanCanvas.height;
        const width = this.bScanCanvas.width;
        
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                flatData.push(this.bScanData[x]?.[y] || 0);
            }
        }
        
        this.medicalViewer.loadImage(new Float32Array(flatData), width, height);
    }
}

function closeViewer() {
    document.getElementById('viewerModal').classList.add('hidden');
}

window.closeViewer = closeViewer;

const style = document.createElement('style');
style.textContent = `
    @keyframes slideIn {
        from { transform: translateX(100%); opacity: 0; }
        to { transform: translateX(0); opacity: 1; }
    }
    @keyframes slideOut {
        from { transform: translateX(0); opacity: 1; }
        to { transform: translateX(100%); opacity: 0; }
    }
`;
document.head.appendChild(style);

document.addEventListener('DOMContentLoaded', () => {
    window.octSimulator = new OCTSimulator();
});
