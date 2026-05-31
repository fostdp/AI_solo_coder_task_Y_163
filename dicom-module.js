const fs = require('fs');
const path = require('path');

class DICOMModule {
    constructor() {
        this.dicomDir = path.join(__dirname, 'dicom_storage');
        if (!fs.existsSync(this.dicomDir)) {
            fs.mkdirSync(this.dicomDir, { recursive: true });
        }

        this.pacsServer = {
            aeTitle: 'OCT_SIMULATOR',
            port: 11112,
            isRunning: false
        };
    }

    createDICOMHeader(params, imageData, segmentation) {
        const now = new Date();
        const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
        const timeStr = now.toISOString().slice(11, 19).replace(/:/g, '');

        const uid = this.generateUID();

        return {
            meta: {
                fileMetaInformationVersion: '01',
                mediaStorageSOPClassUID: '1.2.840.10008.5.1.4.1.1.77.1.6',
                mediaStorageSOPInstanceUID: uid,
                transferSyntaxUID: '1.2.840.10008.1.2.4.50',
                implementationClassUID: '1.2.826.0.1.3680043.8.498.1',
                implementationVersionName: 'OCT_SIM_V1'
            },
            patient: {
                patientName: 'OCT_SIM^PHANTOM',
                patientID: 'OCT_SIM_001',
                patientBirthDate: '19800101',
                patientSex: 'O'
            },
            study: {
                studyInstanceUID: this.generateUID(),
                studyDate: dateStr,
                studyTime: timeStr,
                studyID: 'STUDY_' + Date.now(),
                accessionNumber: 'ACC_' + Date.now(),
                referringPhysicianName: 'SIMULATOR',
                studyDescription: 'OCT Simulation Study'
            },
            series: {
                seriesInstanceUID: this.generateUID(),
                seriesDate: dateStr,
                seriesTime: timeStr,
                seriesNumber: '1',
                modality: 'OPT',
                seriesDescription: 'Optical Coherence Tomography',
                manufacturer: 'OCT Simulator',
                manufacturerModelName: 'OCT-SIM-2024',
                deviceSerialNumber: 'SERIAL_001'
            },
            equipment: {
                institutionName: 'OCT Simulation Lab',
                manufacturer: 'OCT Simulator',
                manufacturerModelName: 'OCT-SIM-2024'
            },
            image: {
                sopClassUID: '1.2.840.10008.5.1.4.1.1.77.1.6',
                sopInstanceUID: uid,
                imageType: ['ORIGINAL', 'PRIMARY', 'OTHER'],
                imageComments: 'OCT B-scan simulation',
                contentDate: dateStr,
                contentTime: timeStr,
                instanceNumber: '1',
                rows: imageData.height || 512,
                columns: imageData.width || 512,
                bitsAllocated: 16,
                bitsStored: 12,
                highBit: 11,
                pixelRepresentation: 0,
                samplesPerPixel: 1,
                photometricInterpretation: 'MONOCHROME2',
                pixelData: imageData.pixelData || [],
                windowCenter: 2048,
                windowWidth: 4096,
                rescaleIntercept: 0,
                rescaleSlope: 1
            },
            octParameters: {
                centerWavelength: params.centerWavelength || 840,
                bandwidth: params.bandwidth || 80,
                axialResolution: params.axialResolution || 5,
                scanDepth: params.scanDepth || 2.0,
                scanSpeed: params.scanSpeed || 20000,
                noiseLevel: params.noiseLevel || 0.3,
                scatteringCoefficient: params.scatteringCoeff || 0.8,
                multipleScatteringOrder: params.multipleScatteringOrder || 3
            },
            segmentation: segmentation || null
        };
    }

    generateUID() {
        return '1.2.826.0.1.3680043.8.498.' + Date.now() + '.' + Math.floor(Math.random() * 100000);
    }

    convertCanvasToPixelData(canvasData, width, height) {
        const pixelData = new Uint16Array(width * height);

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const idx = (y * width + x);
                const intensity = canvasData[idx] || 0;
                pixelData[idx] = Math.floor(intensity * 4095);
            }
        }

        return pixelData;
    }

    serializeDICOM(header) {
        const binaryData = Buffer.alloc(8192 * 1024);
        let offset = 0;

        offset = this.writeDICOMTag(binaryData, offset, 'DICM', null);

        const writeGroup = (group, data) => {
            Object.entries(data).forEach(([key, value]) => {
                const tag = this.getTagCode(group, key);
                if (tag) {
                    offset = this.writeDICOMElement(binaryData, offset, tag, value);
                }
            });
        };

        writeGroup('meta', header.meta);
        writeGroup('patient', header.patient);
        writeGroup('study', header.study);
        writeGroup('series', header.series);
        writeGroup('equipment', header.equipment);
        writeGroup('image', header.image);

        const octTag = this.getTagCode('oct', 'parameters');
        if (octTag) {
            const octJson = JSON.stringify(header.octParameters);
            offset = this.writeDICOMElement(binaryData, offset, octTag, octJson);
        }

        const segTag = this.getTagCode('oct', 'segmentation');
        if (segTag && header.segmentation) {
            const segJson = JSON.stringify(header.segmentation);
            offset = this.writeDICOMElement(binaryData, offset, segTag, segJson);
        }

        return binaryData.slice(0, offset);
    }

    writeDICOMTag(buffer, offset, tag, value) {
        const tagBytes = Buffer.from(tag, 'ascii');
        tagBytes.copy(buffer, offset);
        return offset + 4;
    }

    writeDICOMElement(buffer, offset, tag, value) {
        const group = parseInt(tag.substring(0, 4), 16);
        const element = parseInt(tag.substring(4, 8), 16);

        buffer.writeUInt16LE(group, offset);
        offset += 2;
        buffer.writeUInt16LE(element, offset);
        offset += 2;

        if (Array.isArray(value)) {
            value = value.join('\\');
        }

        const valueStr = String(value);
        const valueBuffer = Buffer.from(valueStr, 'utf8');
        const length = valueBuffer.length;

        buffer.writeUInt32LE(length, offset);
        offset += 4;

        valueBuffer.copy(buffer, offset);
        offset += length;

        if (length % 2 !== 0) {
            buffer.writeUInt8(0, offset);
            offset++;
        }

        return offset;
    }

    getTagCode(group, key) {
        const tags = {
            meta: {
                mediaStorageSOPClassUID: '00020002',
                mediaStorageSOPInstanceUID: '00020003',
                transferSyntaxUID: '00020010',
                implementationClassUID: '00020012',
                implementationVersionName: '00020013'
            },
            patient: {
                patientName: '00100010',
                patientID: '00100020',
                patientBirthDate: '00100030',
                patientSex: '00100040'
            },
            study: {
                studyInstanceUID: '0020000D',
                studyDate: '00080020',
                studyTime: '00080030',
                studyID: '00200010',
                accessionNumber: '00080050',
                referringPhysicianName: '00080090',
                studyDescription: '00081030'
            },
            series: {
                seriesInstanceUID: '0020000E',
                seriesDate: '00080021',
                seriesTime: '00080031',
                seriesNumber: '00200011',
                modality: '00080060',
                seriesDescription: '0008103E',
                manufacturer: '00080070',
                manufacturerModelName: '00081090',
                deviceSerialNumber: '00181000'
            },
            equipment: {
                institutionName: '00080080',
                manufacturer: '00080070',
                manufacturerModelName: '00081090'
            },
            image: {
                sopClassUID: '00080016',
                sopInstanceUID: '00080018',
                imageType: '00080008',
                imageComments: '00204000',
                contentDate: '00080023',
                contentTime: '00080033',
                instanceNumber: '00200013',
                rows: '00280010',
                columns: '00280011',
                bitsAllocated: '00280100',
                bitsStored: '00280101',
                highBit: '00280102',
                pixelRepresentation: '00280103',
                samplesPerPixel: '00280002',
                photometricInterpretation: '00280004',
                windowCenter: '00281050',
                windowWidth: '00281051',
                rescaleIntercept: '00281052',
                rescaleSlope: '00281053'
            },
            oct: {
                parameters: '7FE10010',
                segmentation: '7FE10011'
            }
        };

        return tags[group]?.[key] || null;
    }

    saveDICOMFile(header, filename) {
        const binaryData = this.serializeDICOM(header);
        const filePath = path.join(this.dicomDir, filename);

        fs.writeFileSync(filePath, binaryData);

        return {
            path: filePath,
            size: binaryData.length,
            uid: header.image.sopInstanceUID
        };
    }

    loadDICOMFile(filename) {
        const filePath = path.join(this.dicomDir, filename);

        if (!fs.existsSync(filePath)) {
            throw new Error('DICOM file not found');
        }

        const data = fs.readFileSync(filePath);
        return this.parseDICOM(data);
    }

    parseDICOM(data) {
        const header = {
            meta: {},
            patient: {},
            study: {},
            series: {},
            equipment: {},
            image: {},
            octParameters: null,
            segmentation: null
        };

        let offset = 0;

        const magic = data.slice(offset, offset + 4).toString('ascii');
        if (magic !== 'DICM') {
            throw new Error('Not a valid DICOM file');
        }
        offset += 4;

        while (offset < data.length - 8) {
            const group = data.readUInt16LE(offset);
            offset += 2;
            const element = data.readUInt16LE(offset);
            offset += 2;
            const length = data.readUInt32LE(offset);
            offset += 4;

            if (length > 0 && offset + length <= data.length) {
                const value = data.slice(offset, offset + length).toString('utf8').replace(/\0/g, '');
                offset += length + (length % 2);

                this.setDICOMField(header, group, element, value);
            }
        }

        return header;
    }

    setDICOMField(header, group, element, value) {
        const tag = group.toString(16).padStart(4, '0').toUpperCase() +
            element.toString(16).padStart(4, '0').toUpperCase();

        const fieldMap = {
            '00100010': ['patient', 'patientName'],
            '00100020': ['patient', 'patientID'],
            '00100030': ['patient', 'patientBirthDate'],
            '00100040': ['patient', 'patientSex'],
            '0020000D': ['study', 'studyInstanceUID'],
            '00080020': ['study', 'studyDate'],
            '00080030': ['study', 'studyTime'],
            '00200010': ['study', 'studyID'],
            '00080050': ['study', 'accessionNumber'],
            '00081030': ['study', 'studyDescription'],
            '0020000E': ['series', 'seriesInstanceUID'],
            '00080060': ['series', 'modality'],
            '0008103E': ['series', 'seriesDescription'],
            '00280010': ['image', 'rows'],
            '00280011': ['image', 'columns'],
            '00280100': ['image', 'bitsAllocated'],
            '00280101': ['image', 'bitsStored'],
            '00281050': ['image', 'windowCenter'],
            '00281051': ['image', 'windowWidth'],
            '7FE10010': ['octParameters', null],
            '7FE10011': ['segmentation', null]
        };

        const mapping = fieldMap[tag];
        if (mapping) {
            if (mapping[0] === 'octParameters' && mapping[1] === null) {
                try {
                    header.octParameters = JSON.parse(value);
                } catch (e) {}
            } else if (mapping[0] === 'segmentation' && mapping[1] === null) {
                try {
                    header.segmentation = JSON.parse(value);
                } catch (e) {}
            } else {
                header[mapping[0]][mapping[1]] = value;
            }
        }
    }

    queryDICOM(query) {
        const results = [];

        if (!fs.existsSync(this.dicomDir)) {
            return results;
        }

        const files = fs.readdirSync(this.dicomDir).filter(f => f.endsWith('.dcm'));

        for (const file of files) {
            try {
                const header = this.loadDICOMFile(file);

                if (query.patientID && header.patient.patientID !== query.patientID) {
                    continue;
                }

                if (query.studyDate && header.study.studyDate !== query.studyDate) {
                    continue;
                }

                if (query.modality && header.series.modality !== query.modality) {
                    continue;
                }

                results.push({
                    filename: file,
                    patientID: header.patient.patientID,
                    patientName: header.patient.patientName,
                    studyDate: header.study.studyDate,
                    modality: header.series.modality,
                    description: header.series.seriesDescription
                });
            } catch (e) {
                console.error('Error reading DICOM file:', file, e.message);
            }
        }

        return results;
    }

    startPACSServer(port = 11112) {
        const net = require('net');

        if (this.pacsServer.isRunning) {
            return { success: false, message: 'PACS server already running' };
        }

        this.pacsServer.port = port;
        this.pacsServer.server = net.createServer((socket) => {
            this.handlePACSConnection(socket);
        });

        this.pacsServer.server.listen(port, () => {
            this.pacsServer.isRunning = true;
            console.log(`PACS server listening on port ${port}`);
        });

        return { success: true, port };
    }

    stopPACSServer() {
        if (this.pacsServer.server) {
            this.pacsServer.server.close();
            this.pacsServer.isRunning = false;
        }
    }

    handlePACSConnection(socket) {
        let buffer = Buffer.alloc(0);

        socket.on('data', (data) => {
            buffer = Buffer.concat([buffer, data]);

            while (buffer.length >= 8) {
                const group = buffer.readUInt16LE(0);
                const element = buffer.readUInt16LE(2);
                const length = buffer.readUInt32LE(4);

                if (buffer.length < 8 + length) break;

                const value = buffer.slice(8, 8 + length);
                buffer = buffer.slice(8 + length);

                this.processPACSPDU(socket, group, element, value);
            }
        });

        socket.on('close', () => {
        });
    }

    processPACSPDU(socket, group, element, value) {
        const command = (group << 16) | element;

        const responses = {
            C_ECHO_REQUEST: 0x00300000,
            C_FIND_REQUEST: 0x00200000,
            C_STORE_REQUEST: 0x00010000,
            C_MOVE_REQUEST: 0x00210000
        };

        if (group === 0x0001 && element === 0x0001) {
            const response = Buffer.alloc(8);
            response.writeUInt16LE(0x0001, 0);
            response.writeUInt16LE(0x0001, 2);
            response.writeUInt32LE(0, 4);
            socket.write(response);
        }

        if (group === 0x0020 && element === 0x0000) {
            const results = this.queryDICOM({});
            const jsonResponse = JSON.stringify(results);
            const response = Buffer.alloc(8 + Buffer.byteLength(jsonResponse));
            response.writeUInt16LE(0x0020, 0);
            response.writeUInt16LE(0x0000, 2);
            response.writeUInt32LE(Buffer.byteLength(jsonResponse), 4);
            response.write(jsonResponse, 8);
            socket.write(response);
        }
    }

    generateDICOMFromBScan(bScanData, params, segmentation) {
        const width = bScanData.length;
        const height = bScanData[0]?.length || 256;

        const pixelData = new Uint16Array(width * height);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const intensity = bScanData[x]?.[y] || 0;
                pixelData[y * width + x] = Math.floor(intensity * 4095);
            }
        }

        const header = this.createDICOMHeader(
            params,
            { width, height, pixelData: Array.from(pixelData) },
            segmentation
        );

        const filename = `OCT_${Date.now()}.dcm`;
        const result = this.saveDICOMFile(header, filename);

        return {
            ...result,
            filename,
            width,
            height
        };
    }

    listDICOMFiles() {
        if (!fs.existsSync(this.dicomDir)) {
            return [];
        }

        return fs.readdirSync(this.dicomDir)
            .filter(f => f.endsWith('.dcm'))
            .map(f => {
                const stat = fs.statSync(path.join(this.dicomDir, f));
                return {
                    filename: f,
                    size: stat.size,
                    created: stat.birthtime
                };
            });
    }

    getPACSServerStatus() {
        return {
            aeTitle: this.pacsServer.aeTitle,
            port: this.pacsServer.port,
            isRunning: this.pacsServer.isRunning,
            storageDir: this.dicomDir,
            fileCount: this.listDICOMFiles().length
        };
    }
}

module.exports = { DICOMModule };
