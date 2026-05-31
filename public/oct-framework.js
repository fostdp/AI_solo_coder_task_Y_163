class OCTImagingFramework {
    constructor(config = {}) {
        this.config = {
            centerWavelength: config.centerWavelength || 840,
            refractiveIndex: config.refractiveIndex || 1.38,
            scanDepth: config.scanDepth || 2.0,
            aScanPoints: config.aScanPoints || 512,
            spectralPoints: config.spectralPoints || 1024,
            scatteringCoeff: config.scatteringCoeff || 0.8,
            anisotropy: config.anisotropy || 0.9,
            multipleScatteringOrder: config.multipleScatteringOrder || 3,
            ...config
        };

        this.interferenceModule = new InterferenceSpectrum(this.config);
        this.scatteringModule = new ScatteringOptics(this.config);
        this.segmentationModule = new LayerSegmentation(this.config);
        this.storageModule = new StructuredDataStorage();

        this.retinaModel = this.createRetinaModel();
    }

    createRetinaModel() {
        return {
            layers: [
                { id: 'NFL', name: '神经纤维层', y: 0.05, thickness: 0.03, reflectivity: 0.85, scattering: 1.2, color: '#ff6b6b' },
                { id: 'GCL', name: '神经节细胞层', y: 0.08, thickness: 0.05, reflectivity: 0.55, scattering: 0.9, color: '#feca57' },
                { id: 'IPL', name: '内丛状层', y: 0.13, thickness: 0.04, reflectivity: 0.45, scattering: 0.8, color: '#48dbfb' },
                { id: 'INL', name: '内核层', y: 0.17, thickness: 0.06, reflectivity: 0.65, scattering: 1.0, color: '#1dd1a1' },
                { id: 'OPL', name: '外丛状层', y: 0.23, thickness: 0.04, reflectivity: 0.40, scattering: 0.7, color: '#5f27cd' },
                { id: 'ONL', name: '外核层', y: 0.27, thickness: 0.08, reflectivity: 0.50, scattering: 0.85, color: '#00d2d3' },
                { id: 'ELM', name: '外界膜', y: 0.35, thickness: 0.02, reflectivity: 0.90, scattering: 1.5, color: '#ff9ff3' },
                { id: 'ISOS', name: '内外节连接', y: 0.37, thickness: 0.03, reflectivity: 0.95, scattering: 1.8, color: '#54a0ff' },
                { id: 'RPE', name: '视网膜色素上皮', y: 0.42, thickness: 0.02, reflectivity: 0.88, scattering: 2.0, color: '#ff6348' },
                { id: 'CHOR', name: '脉络膜', y: 0.45, thickness: 0.25, reflectivity: 0.35, scattering: 2.5, color: '#747d8c' }
            ],
            totalThickness: 0.7
        };
    }

    simulateAScan(scanPosition = 0, params = {}) {
        const bandwidth = params.bandwidth || 80;
        const axialResolution = params.axialResolution || 5;
        const noiseLevel = params.noiseLevel || 0.3;
        const effectiveResolution = this.interferenceModule.calculateEffectiveResolution(bandwidth, axialResolution);

        const tissueProfile = this.scatteringModule.generateTissueProfile(
            this.retinaModel,
            scanPosition,
            this.config.aScanPoints
        );

        const spectralData = this.interferenceModule.generateSpectrum(tissueProfile, bandwidth);
        const complexSpectrum = this.interferenceModule.applySpectralWindow(spectralData, bandwidth);
        const rawAScan = this.interferenceModule.performFFT(complexSpectrum);
        const processedAScan = this.scatteringModule.applyScatteringCorrection(
            rawAScan,
            tissueProfile,
            noiseLevel
        );

        const segmentation = this.segmentationModule.segmentLayers(processedAScan, this.retinaModel);

        return {
            raw: rawAScan,
            processed: processedAScan,
            spectrum: spectralData,
            tissueProfile: tissueProfile,
            segmentation: segmentation,
            resolution: effectiveResolution,
            metadata: {
                bandwidth,
                axialResolution: effectiveResolution,
                scanPosition,
                timestamp: Date.now()
            }
        };
    }

    simulateBScan(width, params = {}) {
        const bScanData = [];
        const segmentations = [];

        for (let x = 0; x < width; x++) {
            const aScan = this.simulateAScan(x / width, params);
            bScanData.push(aScan.processed);
            segmentations.push(aScan.segmentation);
        }

        const avgSegmentation = this.segmentationModule.averageSegmentations(segmentations);
        const thicknessMap = this.segmentationModule.generateThicknessMap(segmentations, width);

        return {
            data: bScanData,
            segmentations: segmentations,
            averageSegmentation: avgSegmentation,
            thicknessMap: thicknessMap,
            structuredData: this.storageModule.createBScanStructuredData(
                bScanData,
                avgSegmentation,
                thicknessMap,
                params
            )
        };
    }

    getModule(moduleName) {
        const modules = {
            interference: this.interferenceModule,
            scattering: this.scatteringModule,
            segmentation: this.segmentationModule,
            storage: this.storageModule
        };
        return modules[moduleName];
    }
}

class InterferenceSpectrum {
    constructor(config) {
        this.config = config;
    }

    calculateTheoreticalResolution(bandwidth) {
        const { centerWavelength, refractiveIndex } = this.config;
        return (0.44 * centerWavelength * centerWavelength) / (bandwidth * 1000 * refractiveIndex);
    }

    calculateEffectiveResolution(bandwidth, userResolution) {
        const theoretical = this.calculateTheoreticalResolution(bandwidth);
        return Math.max(theoretical, userResolution);
    }

    generateSpectrum(tissueProfile, bandwidth) {
        const { centerWavelength, spectralPoints } = this.config;
        const spectrum = new Array(spectralPoints).fill(0).map(() => ({ real: 0, imag: 0 }));

        for (let i = 0; i < spectralPoints; i++) {
            const wavelength = centerWavelength + (i / spectralPoints - 0.5) * bandwidth * 2;
            const k = 2 * Math.PI / wavelength;

            const gaussianEnvelope = Math.exp(-Math.pow((wavelength - centerWavelength) / (bandwidth / 2.355), 2));

            let reflectivity = 0;
            for (let d = 0; d < tissueProfile.length; d++) {
                const depth = d / tissueProfile.length * this.config.scanDepth;
                const phase = 2 * k * depth * this.config.refractiveIndex;
                reflectivity += tissueProfile[d] * Math.cos(phase);
            }

            spectrum[i].real = reflectivity * gaussianEnvelope;
            spectrum[i].imag = 0;
        }

        return spectrum;
    }

    applySpectralWindow(spectrum, bandwidth) {
        const n = spectrum.length;
        const windowed = spectrum.map((point, i) => {
            const x = (i - n / 2) / (n / 2);
            const gaussian = Math.exp(-Math.pow(x * 2, 2));
            return {
                real: point.real * gaussian,
                imag: point.imag * gaussian
            };
        });
        return windowed;
    }

    performFFT(spectrum) {
        const n = spectrum.length;
        const result = this.fft(spectrum);
        const magnitude = result.slice(0, n / 2).map(point =>
            Math.sqrt(point.real * point.real + point.imag * point.imag)
        );

        const maxVal = Math.max(...magnitude);
        return maxVal > 0 ? magnitude.map(v => v / maxVal) : magnitude;
    }

    fft(data) {
        const n = data.length;
        if (n <= 1) return data;

        const even = [];
        const odd = [];
        for (let i = 0; i < n; i += 2) {
            even.push(data[i]);
            odd.push(data[i + 1] || { real: 0, imag: 0 });
        }

        const fftEven = this.fft(even);
        const fftOdd = this.fft(odd);

        const result = new Array(n);
        for (let k = 0; k < n / 2; k++) {
            const angle = -2 * Math.PI * k / n;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            const tReal = fftOdd[k].real * cos - fftOdd[k].imag * sin;
            const tImag = fftOdd[k].real * sin + fftOdd[k].imag * cos;

            result[k] = {
                real: fftEven[k].real + tReal,
                imag: fftEven[k].imag + tImag
            };
            result[k + n / 2] = {
                real: fftEven[k].real - tReal,
                imag: fftEven[k].imag - tImag
            };
        }

        return result;
    }
}

class ScatteringOptics {
    constructor(config) {
        this.config = config;
    }

    generateTissueProfile(retinaModel, scanPosition, points) {
        const profile = new Array(points).fill(0);
        const centerY = 0.3;
        const depthScale = 0.6 / points;

        for (let i = 0; i < points; i++) {
            const normalizedY = (i / points - centerY) / 0.6;
            
            for (const layer of retinaModel.layers) {
                const layerStart = layer.y;
                const layerEnd = layer.y + layer.thickness;
                
                if (normalizedY >= layerStart && normalizedY <= layerEnd) {
                    const relativePos = (normalizedY - layerStart) / layer.thickness;
                    const gaussian = Math.exp(-Math.pow((relativePos - 0.5) * 4, 2));
                    profile[i] += layer.reflectivity * gaussian;
                }

                const edgeDistance = Math.min(
                    Math.abs(normalizedY - layerStart),
                    Math.abs(normalizedY - layerEnd)
                );
                if (edgeDistance < 0.02) {
                    profile[i] += layer.reflectivity * 0.5 * Math.exp(-Math.pow(edgeDistance / 0.01, 2));
                }
            }
        }

        return profile;
    }

    applyScatteringCorrection(aScan, tissueProfile, noiseLevel) {
        const points = aScan.length;
        const corrected = new Array(points);

        for (let i = 0; i < points; i++) {
            const normalizedDepth = i / points;
            
            const singleScatter = aScan[i] * Math.exp(-this.config.scatteringCoeff * normalizedDepth);
            const multipleScatter = this.calculateMultipleScattering(normalizedDepth, tissueProfile, i);
            
            const totalSignal = singleScatter + multipleScatter * 0.15;
            
            const depthDependentNoise = noiseLevel * (1 + normalizedDepth * 0.5);
            const noise = (Math.random() * 2 - 1) * depthDependentNoise;
            const speckle = this.generateSpeckle() * noiseLevel * 0.4;
            
            corrected[i] = Math.max(0, Math.min(1, totalSignal + noise + speckle));
        }

        return corrected;
    }

    calculateMultipleScattering(depth, tissueProfile, index) {
        let contribution = 0;
        const order = this.config.multipleScatteringOrder;
        
        for (let n = 1; n <= order; n++) {
            const scatteringProbability = Math.pow(1 - Math.exp(-this.config.scatteringCoeff * depth), n);
            const phaseDecoherence = Math.exp(-n * 0.5);
            const anisotropyFactor = Math.pow(this.config.anisotropy, n);
            
            const localContribution = tissueProfile[index] * scatteringProbability * phaseDecoherence * anisotropyFactor;
            contribution += localContribution / (n * n);
        }
        
        return contribution;
    }

    generateSpeckle() {
        const u1 = Math.random();
        const u2 = Math.random();
        const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        return z;
    }

    calculatePenetrationDepth(threshold = 0.1) {
        let depth = 0;
        const step = 0.01;
        while (depth < 5.0) {
            const signal = Math.exp(-this.config.scatteringCoeff * depth);
            if (signal <= threshold) return depth;
            depth += step;
        }
        return depth;
    }
}

class LayerSegmentation {
    constructor(config) {
        this.config = config;
    }

    segmentLayers(aScan, retinaModel) {
        const peaks = this.detectPeaks(aScan);
        const boundaries = this.refineBoundaries(aScan, peaks);
        const layers = this.matchLayers(boundaries, retinaModel);
        const quality = this.calculateSegmentationQuality(aScan, layers);

        return {
            boundaries: boundaries,
            layers: layers,
            quality: quality,
            peakCount: peaks.length
        };
    }

    detectPeaks(aScan, threshold = 0.25, minDistance = 8) {
        const peaks = [];
        for (let i = 2; i < aScan.length - 2; i++) {
            if (aScan[i] > threshold &&
                aScan[i] > aScan[i - 1] && aScan[i] > aScan[i + 1] &&
                aScan[i] > aScan[i - 2] && aScan[i] > aScan[i + 2]) {
                
                if (peaks.length === 0 || i - peaks[peaks.length - 1].index > minDistance) {
                    peaks.push({
                        index: i,
                        value: aScan[i],
                        depth: i / aScan.length * this.config.scanDepth
                    });
                }
            }
        }
        return peaks.sort((a, b) => b.value - a.value);
    }

    refineBoundaries(aScan, peaks) {
        const boundaries = [];
        const topPeaks = peaks.slice(0, 12).sort((a, b) => a.index - b.index);

        for (const peak of topPeaks) {
            let left = peak.index;
            let right = peak.index;
            
            while (left > 0 && aScan[left] > peak.value * 0.5) left--;
            while (right < aScan.length - 1 && aScan[right] > peak.value * 0.5) right++;

            boundaries.push({
                index: peak.index,
                leftEdge: left,
                rightEdge: right,
                value: peak.value,
                depth: peak.depth
            });
        }

        return boundaries;
    }

    matchLayers(boundaries, retinaModel) {
        const layers = [];
        const modelLayers = retinaModel.layers;

        for (let i = 0; i < Math.min(boundaries.length - 1, modelLayers.length); i++) {
            const start = boundaries[i];
            const end = boundaries[i + 1];
            const modelLayer = modelLayers[i];

            const thickness = (end.index - start.index) / this.config.aScanPoints * this.config.scanDepth;
            const thicknessUm = thickness * 1000;

            layers.push({
                layerId: modelLayer.id,
                layerName: modelLayer.name,
                startIndex: start.index,
                endIndex: end.index,
                startDepth: start.depth,
                endDepth: end.depth,
                thicknessMm: thickness,
                thicknessUm: thicknessUm,
                expectedThicknessUm: modelLayer.thickness * 1000 * this.config.scanDepth,
                peakIntensity: start.value,
                confidence: this.calculateConfidence(start, end, modelLayer)
            });
        }

        return layers;
    }

    calculateConfidence(start, end, modelLayer) {
        const thicknessRatio = (end.index - start.index) / 
            (modelLayer.thickness * this.config.aScanPoints);
        const intensityScore = start.value;
        
        const thicknessConfidence = Math.exp(-Math.pow(Math.log(thicknessRatio), 2));
        const intensityConfidence = Math.min(1, start.value * 1.5);
        
        return thicknessConfidence * 0.6 + intensityConfidence * 0.4;
    }

    calculateSegmentationQuality(aScan, segmentation) {
        if (!segmentation.layers || segmentation.layers.length === 0) return 0;

        const avgConfidence = segmentation.layers.reduce((sum, l) => sum + l.confidence, 0) 
            / segmentation.layers.length;
        const layerCoverage = segmentation.layers.length / 10;
        const snr = this.calculateSNR(aScan);

        return (avgConfidence * 0.5 + layerCoverage * 0.3 + snr * 0.2);
    }

    calculateSNR(aScan) {
        const signalRegion = aScan.slice(50, 200);
        const noiseRegion = aScan.slice(400, 500);
        
        const signalMean = signalRegion.reduce((a, b) => a + b, 0) / signalRegion.length;
        const noiseStd = Math.sqrt(
            noiseRegion.reduce((sum, v) => sum + Math.pow(v - noiseRegion.reduce((a, b) => a + b, 0) / noiseRegion.length, 2), 0) 
            / noiseRegion.length
        );

        return noiseStd > 0 ? Math.min(1, signalMean / (noiseStd * 3)) : 0.5;
    }

    averageSegmentations(segmentations) {
        if (segmentations.length === 0) return null;

        const layerMap = new Map();

        for (const seg of segmentations) {
            if (!seg.layers) continue;
            for (const layer of seg.layers) {
                if (!layerMap.has(layer.layerId)) {
                    layerMap.set(layer.layerId, []);
                }
                layerMap.get(layer.layerId).push(layer);
            }
        }

        const averagedLayers = [];
        for (const [layerId, layers] of layerMap) {
            if (layers.length === 0) continue;

            const avgLayer = {
                layerId: layerId,
                layerName: layers[0].layerName,
                avgStartIndex: layers.reduce((s, l) => s + l.startIndex, 0) / layers.length,
                avgEndIndex: layers.reduce((s, l) => s + l.endIndex, 0) / layers.length,
                avgThicknessUm: layers.reduce((s, l) => s + l.thicknessUm, 0) / layers.length,
                stdThicknessUm: Math.sqrt(
                    layers.reduce((s, l) => s + Math.pow(l.thicknessUm - 
                        layers.reduce((a, b) => a + b.thicknessUm, 0) / layers.length, 2), 0) 
                    / layers.length
                ),
                avgConfidence: layers.reduce((s, l) => s + l.confidence, 0) / layers.length,
                sampleCount: layers.length
            };

            averagedLayers.push(avgLayer);
        }

        return {
            layers: averagedLayers.sort((a, b) => a.avgStartIndex - b.avgStartIndex),
            totalQuality: segmentations.reduce((s, seg) => s + (seg.quality || 0), 0) / segmentations.length
        };
    }

    generateThicknessMap(segmentations, width) {
        const map = {};
        
        for (let x = 0; x < segmentations.length; x++) {
            const seg = segmentations[x];
            if (!seg.layers) continue;
            
            for (const layer of seg.layers) {
                if (!map[layer.layerId]) {
                    map[layer.layerId] = new Array(width).fill(null);
                }
                map[layer.layerId][x] = layer.thicknessUm;
            }
        }

        return map;
    }
}

class StructuredDataStorage {
    createBScanStructuredData(bScanData, segmentation, thicknessMap, params) {
        return {
            version: '1.0',
            type: 'OCT_BSCAN',
            timestamp: new Date().toISOString(),
            parameters: {
                bandwidth: params.bandwidth,
                axialResolution: params.axialResolution,
                scanSpeed: params.scanSpeed,
                noiseLevel: params.noiseLevel,
                scanWidth: bScanData.length,
                scanDepth: bScanData[0]?.length || 0
            },
            segmentation: {
                quality: segmentation?.totalQuality,
                layers: segmentation?.layers?.map(layer => ({
                    id: layer.layerId,
                    name: layer.layerName,
                    thickness: {
                        mean: layer.avgThicknessUm,
                        std: layer.stdThicknessUm,
                        unit: 'um'
                    },
                    confidence: layer.avgConfidence,
                    measurements: layer.sampleCount
                })) || []
            },
            thicknessProfile: thicknessMap ? Object.keys(thicknessMap).map(layerId => ({
                layerId: layerId,
                profile: thicknessMap[layerId]
            })) : [],
            statistics: this.calculateStatistics(segmentation),
            checksum: this.generateChecksum(bScanData)
        };
    }

    calculateStatistics(segmentation) {
        if (!segmentation?.layers) return null;

        const layers = segmentation.layers;
        const totalThickness = layers.reduce((sum, l) => sum + l.avgThicknessUm, 0);

        return {
            totalRetinalThicknessUm: totalThickness,
            layerCount: layers.length,
            avgConfidence: layers.reduce((s, l) => s + l.avgConfidence, 0) / layers.length,
            minThicknessUm: Math.min(...layers.map(l => l.avgThicknessUm)),
            maxThicknessUm: Math.max(...layers.map(l => l.avgThicknessUm))
        };
    }

    generateChecksum(data) {
        let hash = 0;
        const sampleRate = Math.max(1, Math.floor(data.length / 100));
        
        for (let i = 0; i < data.length; i += sampleRate) {
            const row = data[i];
            for (let j = 0; j < row.length; j += sampleRate) {
                hash = ((hash << 5) - hash) + Math.floor(row[j] * 1000);
                hash |= 0;
            }
        }
        
        return Math.abs(hash).toString(16);
    }

    validateStructuredData(data) {
        const required = ['version', 'type', 'timestamp', 'parameters', 'segmentation'];
        const missing = required.filter(field => !data[field]);
        
        if (missing.length > 0) {
            return { valid: false, error: `Missing fields: ${missing.join(', ')}` };
        }

        if (data.type !== 'OCT_BSCAN') {
            return { valid: false, error: 'Invalid data type' };
        }

        return { valid: true };
    }

    exportToJSON(data) {
        return JSON.stringify(data, null, 2);
    }

    importFromJSON(jsonString) {
        try {
            const data = JSON.parse(jsonString);
            const validation = this.validateStructuredData(data);
            if (!validation.valid) {
                throw new Error(validation.error);
            }
            return data;
        } catch (e) {
            throw new Error(`Failed to import: ${e.message}`);
        }
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        OCTImagingFramework,
        InterferenceSpectrum,
        ScatteringOptics,
        LayerSegmentation,
        StructuredDataStorage
    };
}
