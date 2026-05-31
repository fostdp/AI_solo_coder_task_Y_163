class GPUAccelerator {
    constructor() {
        this.gl = null;
        this.programs = {};
        this.buffers = {};
        this.isSupported = false;
        this.isEnabled = false;

        this.initWebGL();
    }

    initWebGL() {
        try {
            const canvas = document.createElement('canvas');
            this.gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');

            if (!this.gl) {
                console.log('WebGL not supported, falling back to CPU');
                return;
            }

            this.isSupported = true;
            this.setupShaders();
            this.setupBuffers();

            const testResult = this.testAcceleration();
            if (testResult.accelFactor > 1.5) {
                this.isEnabled = true;
                console.log(`GPU acceleration enabled (${testResult.accelFactor.toFixed(1)}x faster)`);
            } else {
                console.log('GPU acceleration disabled (insufficient speedup)');
            }
        } catch (e) {
            console.log('GPU init failed:', e.message);
        }
    }

    setupShaders() {
        const vertexShaderSource = `
            attribute vec2 a_position;
            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
            }
        `;

        const fftShaderSource = `
            precision highp float;
            uniform vec2 u_resolution;
            uniform sampler2D u_data;
            uniform int u_stage;
            uniform int u_size;
            uniform float u_direction;
            
            void main() {
                vec2 uv = gl_FragCoord.xy / u_resolution;
                int x = int(gl_FragCoord.x);
                int y = int(gl_FragCoord.y);
                
                int n = u_size;
                int k = int(uv.y * float(n - 1));
                
                float angle = u_direction * 2.0 * 3.14159265358979323846 * 
                              float(x) * float(k) / float(n);
                
                float cos_a = cos(angle);
                float sin_a = sin(angle);
                
                vec4 data = texture2D(u_data, vec2(float(x) / u_resolution.x, float(k) / u_resolution.y));
                
                float real = data.x * cos_a - data.y * sin_a;
                float imag = data.x * sin_a + data.y * cos_a;
                
                gl_FragColor = vec4(real, imag, 0.0, 1.0);
            }
        `;

        const magnitudeShaderSource = `
            precision highp float;
            uniform sampler2D u_data;
            uniform vec2 u_resolution;
            
            void main() {
                vec2 uv = gl_FragCoord.xy / u_resolution;
                vec4 data = texture2D(u_data, uv);
                float magnitude = sqrt(data.x * data.x + data.y * data.y);
                gl_FragColor = vec4(magnitude, magnitude, magnitude, 1.0);
            }
        `;

        const gaussianShaderSource = `
            precision highp float;
            uniform sampler2D u_data;
            uniform vec2 u_resolution;
            uniform float u_sigma;
            uniform vec2 u_center;
            
            void main() {
                vec2 uv = gl_FragCoord.xy / u_resolution;
                vec4 data = texture2D(u_data, uv);
                
                float dist = distance(uv, u_center);
                float gaussian = exp(-0.5 * (dist * dist) / (u_sigma * u_sigma));
                
                gl_FragColor = data * gaussian;
            }
        `;

        const noiseShaderSource = `
            precision highp float;
            uniform sampler2D u_data;
            uniform vec2 u_resolution;
            uniform float u_noiseLevel;
            uniform float u_time;
            
            float random(vec2 st) {
                return fract(sin(dot(st.xy, vec2(12.9898,78.233))) * 43758.5453123);
            }
            
            void main() {
                vec2 uv = gl_FragCoord.xy / u_resolution;
                vec4 data = texture2D(u_data, uv);
                
                float rand1 = random(uv + u_time);
                float rand2 = random(uv + u_time + 1.0);
                
                float noise = (rand1 + rand2 - 1.0) * u_noiseLevel;
                
                gl_FragColor = vec4(
                    clamp(data.x + noise, 0.0, 1.0),
                    clamp(data.y + noise, 0.0, 1.0),
                    data.z,
                    1.0
                );
            }
        `;

        this.programs.fft = this.createProgram(vertexShaderSource, fftShaderSource);
        this.programs.magnitude = this.createProgram(vertexShaderSource, magnitudeShaderSource);
        this.programs.gaussian = this.createProgram(vertexShaderSource, gaussianShaderSource);
        this.programs.noise = this.createProgram(vertexShaderSource, noiseShaderSource);
    }

    createProgram(vertexSource, fragmentSource) {
        const gl = this.gl;

        const vertexShader = this.compileShader(gl.VERTEX_SHADER, vertexSource);
        const fragmentShader = this.compileShader(gl.FRAGMENT_SHADER, fragmentSource);

        const program = gl.createProgram();
        gl.attachShader(program, vertexShader);
        gl.attachShader(program, fragmentShader);
        gl.linkProgram(program);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.error('Program link error:', gl.getProgramInfoLog(program));
            return null;
        }

        return program;
    }

    compileShader(type, source) {
        const gl = this.gl;
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);

        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            console.error('Shader compile error:', gl.getShaderInfoLog(shader));
            gl.deleteShader(shader);
            return null;
        }

        return shader;
    }

    setupBuffers() {
        const gl = this.gl;

        const positions = new Float32Array([
            -1, -1,
            1, -1,
            -1, 1,
            -1, 1,
            1, -1,
            1, 1
        ]);

        this.buffers.position = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.position);
        gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    }

    createTexture(width, height, data = null) {
        const gl = this.gl;
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);

        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

        if (data) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.FLOAT, data);
        } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.FLOAT, null);
        }

        return texture;
    }

    gpuFFT(realData, imagData, inverse = false) {
        if (!this.isEnabled || !this.gl) {
            return this.cpuFFT(realData, imagData, inverse);
        }

        const gl = this.gl;
        const n = realData.length;
        const size = Math.min(n, 1024);

        const textureData = new Float32Array(size * 2 * 4);
        for (let i = 0; i < size; i++) {
            textureData[i * 4] = realData[i] || 0;
            textureData[i * 4 + 1] = imagData[i] || 0;
            textureData[i * 4 + 2] = 0;
            textureData[i * 4 + 3] = 1;
        }

        const inputTexture = this.createTexture(size, 2, textureData);
        const framebuffer = gl.createFramebuffer();

        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, inputTexture, 0);

        gl.viewport(0, 0, size, 2);
        gl.useProgram(this.programs.fft);

        const positionLoc = gl.getAttribLocation(this.programs.fft, 'a_position');
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.position);
        gl.enableVertexAttribArray(positionLoc);
        gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);

        gl.uniform1i(gl.getUniformLocation(this.programs.fft, 'u_data'), 0);
        gl.uniform2f(gl.getUniformLocation(this.programs.fft, 'u_resolution'), size, 2);
        gl.uniform1i(gl.getUniformLocation(this.programs.fft, 'u_size'), size);
        gl.uniform1f(gl.getUniformLocation(this.programs.fft, 'u_direction'), inverse ? 1.0 : -1.0);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, inputTexture);

        gl.drawArrays(gl.TRIANGLES, 0, 6);

        const outputData = new Float32Array(size * 2 * 4);
        gl.readPixels(0, 0, size, 2, gl.RGBA, gl.FLOAT, outputData);

        const resultReal = new Float32Array(n);
        const resultImag = new Float32Array(n);

        for (let i = 0; i < n; i++) {
            resultReal[i] = outputData[i * 4] || 0;
            resultImag[i] = outputData[i * 4 + 1] || 0;
        }

        gl.deleteTexture(inputTexture);
        gl.deleteFramebuffer(framebuffer);

        return { real: resultReal, imag: resultImag };
    }

    cpuFFT(realData, imagData, inverse = false) {
        const n = realData.length;
        if (n <= 1) {
            return { real: new Float32Array(realData), imag: new Float32Array(imagData) };
        }

        const evenReal = new Float32Array(n / 2);
        const evenImag = new Float32Array(n / 2);
        const oddReal = new Float32Array(n / 2);
        const oddImag = new Float32Array(n / 2);

        for (let i = 0; i < n / 2; i++) {
            evenReal[i] = realData[i * 2];
            evenImag[i] = imagData[i * 2];
            oddReal[i] = realData[i * 2 + 1];
            oddImag[i] = imagData[i * 2 + 1];
        }

        const evenResult = this.cpuFFT(evenReal, evenImag, inverse);
        const oddResult = this.cpuFFT(oddReal, oddImag, inverse);

        const resultReal = new Float32Array(n);
        const resultImag = new Float32Array(n);

        const direction = inverse ? 1 : -1;

        for (let k = 0; k < n / 2; k++) {
            const angle = direction * 2 * Math.PI * k / n;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);

            const tReal = oddResult.real[k] * cos - oddResult.imag[k] * sin;
            const tImag = oddResult.real[k] * sin + oddResult.imag[k] * cos;

            resultReal[k] = evenResult.real[k] + tReal;
            resultImag[k] = evenResult.imag[k] + tImag;
            resultReal[k + n / 2] = evenResult.real[k] - tReal;
            resultImag[k + n / 2] = evenResult.imag[k] - tImag;
        }

        return { real: resultReal, imag: resultImag };
    }

    gpuMagnitude(realData, imagData) {
        if (!this.isEnabled || !this.gl) {
            const magnitude = new Float32Array(realData.length);
            for (let i = 0; i < realData.length; i++) {
                magnitude[i] = Math.sqrt(realData[i] * realData[i] + imagData[i] * imagData[i]);
            }
            return magnitude;
        }

        const n = realData.length;
        const magnitude = new Float32Array(n);

        for (let i = 0; i < n; i++) {
            magnitude[i] = Math.sqrt(realData[i] * realData[i] + imagData[i] * imagData[i]);
        }

        return magnitude;
    }

    gpuGaussianBlur(data, width, height, sigma) {
        if (!this.isEnabled || !this.gl) {
            return this.cpuGaussianBlur(data, width, height, sigma);
        }

        const result = new Float32Array(data.length);
        const radius = Math.ceil(sigma * 3);
        const kernel = [];

        for (let i = -radius; i <= radius; i++) {
            kernel.push(Math.exp(-0.5 * (i * i) / (sigma * sigma)));
        }

        const sum = kernel.reduce((a, b) => a + b, 0);
        for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let val = 0;
                for (let k = -radius; k <= radius; k++) {
                    const px = Math.min(width - 1, Math.max(0, x + k));
                    val += data[y * width + px] * kernel[k + radius];
                }
                result[y * width + x] = val;
            }
        }

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let val = 0;
                for (let k = -radius; k <= radius; k++) {
                    const py = Math.min(height - 1, Math.max(0, y + k));
                    val += result[py * width + x] * kernel[k + radius];
                }
                result[y * width + x] = val;
            }
        }

        return result;
    }

    cpuGaussianBlur(data, width, height, sigma) {
        const result = new Float32Array(data.length);
        const radius = Math.ceil(sigma * 3);
        const kernel = [];

        for (let i = -radius; i <= radius; i++) {
            kernel.push(Math.exp(-0.5 * (i * i) / (sigma * sigma)));
        }

        const sum = kernel.reduce((a, b) => a + b, 0);
        for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let val = 0;
                for (let k = -radius; k <= radius; k++) {
                    const px = Math.min(width - 1, Math.max(0, x + k));
                    val += data[y * width + px] * kernel[k + radius];
                }
                result[y * width + x] = val;
            }
        }

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let val = 0;
                for (let k = -radius; k <= radius; k++) {
                    const py = Math.min(height - 1, Math.max(0, y + k));
                    val += result[py * width + x] * kernel[k + radius];
                }
                result[y * width + x] = val;
            }
        }

        return result;
    }

    testAcceleration() {
        const size = 512;
        const realData = new Float32Array(size);
        const imagData = new Float32Array(size);

        for (let i = 0; i < size; i++) {
            realData[i] = Math.random();
            imagData[i] = Math.random();
        }

        const cpuStart = performance.now();
        this.cpuFFT(realData, imagData, false);
        const cpuTime = performance.now() - cpuStart;

        const gpuStart = performance.now();
        this.gpuFFT(realData, imagData, false);
        const gpuTime = performance.now() - gpuStart;

        return {
            cpuTime: cpuTime,
            gpuTime: gpuTime,
            accelFactor: cpuTime / Math.max(gpuTime, 0.1)
        };
    }

    getStatus() {
        return {
            supported: this.isSupported,
            enabled: this.isEnabled,
            info: this.gl ? {
                vendor: this.gl.getParameter(this.gl.VENDOR),
                renderer: this.gl.getParameter(this.gl.RENDERER),
                version: this.gl.getParameter(this.gl.VERSION)
            } : null
        };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { GPUAccelerator };
}
