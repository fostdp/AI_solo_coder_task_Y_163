const express = require('express');
const cors = require('cors');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { DICOMModule } = require('./dicom-module');

const app = express();
const PORT = process.env.PORT || 3000;
const dicom = new DICOMModule();

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('./oct_data.db');

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS scan_params (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bandwidth REAL NOT NULL,
      axial_resolution REAL NOT NULL,
      scan_speed INTEGER NOT NULL,
      noise_level REAL NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      params_id INTEGER,
      image_data TEXT NOT NULL,
      scan_type TEXT NOT NULL,
      segmentation_data TEXT,
      structured_data TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (params_id) REFERENCES scan_params(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS layer_thickness (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER,
      layer_id TEXT NOT NULL,
      layer_name TEXT NOT NULL,
      thickness_mean REAL,
      thickness_std REAL,
      thickness_unit TEXT,
      confidence REAL,
      measurements INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (snapshot_id) REFERENCES snapshots(id)
    )
  `);

  db.all("PRAGMA table_info(snapshots)", (err, columns) => {
    if (err) {
      console.error('Error checking table schema:', err);
      return;
    }
    
    const hasSegmentation = columns.some(col => col.name === 'segmentation_data');
    const hasStructured = columns.some(col => col.name === 'structured_data');
    
    if (!hasSegmentation) {
      db.run('ALTER TABLE snapshots ADD COLUMN segmentation_data TEXT', (alterErr) => {
        if (!alterErr) console.log('Added segmentation_data column');
      });
    }
    
    if (!hasStructured) {
      db.run('ALTER TABLE snapshots ADD COLUMN structured_data TEXT', (alterErr) => {
        if (!alterErr) console.log('Added structured_data column');
      });
    }
  });
});

app.get('/api/params', (req, res) => {
  db.all('SELECT * FROM scan_params ORDER BY created_at DESC LIMIT 10', (err, params) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json(params);
  });
});

app.post('/api/params', (req, res) => {
  const { bandwidth, axial_resolution, scan_speed, noise_level } = req.body;
  const stmt = db.prepare(`
    INSERT INTO scan_params (bandwidth, axial_resolution, scan_speed, noise_level)
    VALUES (?, ?, ?, ?)
  `);
  
  stmt.run(bandwidth, axial_resolution, scan_speed, noise_level, function(err) {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json({ id: this.lastID, ...req.body });
  });
  stmt.finalize();
});

app.get('/api/snapshots', (req, res) => {
  db.all(`
    SELECT s.*, p.bandwidth, p.axial_resolution, p.scan_speed, p.noise_level
    FROM snapshots s
    LEFT JOIN scan_params p ON s.params_id = p.id
    ORDER BY s.created_at DESC
    LIMIT 20
  `, (err, snapshots) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    
    const snapshotIds = snapshots.map(s => s.id);
    if (snapshotIds.length === 0) {
      res.json(snapshots);
      return;
    }
    
    const placeholders = snapshotIds.map(() => '?').join(',');
    db.all(`
      SELECT * FROM layer_thickness 
      WHERE snapshot_id IN (${placeholders})
      ORDER BY snapshot_id, id
    `, snapshotIds, (layerErr, layers) => {
      if (layerErr) {
        console.error('Error loading layers:', layerErr);
        res.json(snapshots);
        return;
      }
      
      const layersBySnapshot = {};
      layers.forEach(layer => {
        if (!layersBySnapshot[layer.snapshot_id]) {
          layersBySnapshot[layer.snapshot_id] = [];
        }
        layersBySnapshot[layer.snapshot_id].push(layer);
      });
      
      snapshots.forEach(s => {
        s.layer_thickness = layersBySnapshot[s.id] || [];
      });
      
      res.json(snapshots);
    });
  });
});

app.post('/api/snapshots', (req, res) => {
  const { params_id, image_data, scan_type, segmentation_data, structured_data } = req.body;
  const stmt = db.prepare(`
    INSERT INTO snapshots (params_id, image_data, scan_type, segmentation_data, structured_data)
    VALUES (?, ?, ?, ?, ?)
  `);
  
  stmt.run(params_id || null, image_data, scan_type, segmentation_data || null, structured_data || null, function(err) {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    
    const snapshotId = this.lastID;
    
    if (structured_data && structured_data.segmentation && structured_data.segmentation.layers) {
      const layerStmt = db.prepare(`
        INSERT INTO layer_thickness 
        (snapshot_id, layer_id, layer_name, thickness_mean, thickness_std, thickness_unit, confidence, measurements)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      
      db.serialize(() => {
        structured_data.segmentation.layers.forEach(layer => {
          layerStmt.run(
            snapshotId,
            layer.id,
            layer.name,
            layer.thickness?.mean,
            layer.thickness?.std,
            layer.thickness?.unit,
            layer.confidence,
            layer.measurements
          );
        });
        layerStmt.finalize();
      });
    }
    
    res.json({ id: snapshotId });
  });
  stmt.finalize();
});

app.get('/api/snapshots/:id/layers', (req, res) => {
  db.all('SELECT * FROM layer_thickness WHERE snapshot_id = ? ORDER BY id', req.params.id, (err, layers) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json(layers);
  });
});

app.get('/api/layers/statistics', (req, res) => {
  db.all(`
    SELECT 
      layer_id,
      layer_name,
      AVG(thickness_mean) as avg_thickness,
      MIN(thickness_mean) as min_thickness,
      MAX(thickness_mean) as max_thickness,
      COUNT(*) as sample_count
    FROM layer_thickness
    GROUP BY layer_id, layer_name
    ORDER BY id
  `, (err, stats) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json(stats);
  });
});

app.delete('/api/snapshots/:id', (req, res) => {
  db.run('DELETE FROM snapshots WHERE id = ?', req.params.id, function(err) {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    db.run('DELETE FROM layer_thickness WHERE snapshot_id = ?', req.params.id);
    res.json({ success: true });
  });
});

app.get('/api/dicom/files', (req, res) => {
  try {
    const files = dicom.listDICOMFiles();
    res.json(files);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/dicom/generate', (req, res) => {
  try {
    const { bScanData, params, segmentation } = req.body;
    const result = dicom.generateDICOMFromBScan(bScanData, params, segmentation);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/dicom/:filename', (req, res) => {
  try {
    const header = dicom.loadDICOMFile(req.params.filename);
    res.json({
      filename: req.params.filename,
      patient: header.patient,
      study: header.study,
      series: header.series,
      image: header.image,
      octParameters: header.octParameters,
      segmentation: header.segmentation
    });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.get('/api/dicom/:filename/download', (req, res) => {
  const filePath = path.join(dicom.dicomDir, req.params.filename);
  if (require('fs').existsSync(filePath)) {
    res.download(filePath);
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

app.delete('/api/dicom/:filename', (req, res) => {
  try {
    const filePath = path.join(dicom.dicomDir, req.params.filename);
    if (require('fs').existsSync(filePath)) {
      require('fs').unlinkSync(filePath);
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'File not found' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/dicom/query', (req, res) => {
  try {
    const results = dicom.queryDICOM(req.query);
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/pacs/status', (req, res) => {
  res.json(dicom.getPACSServerStatus());
});

app.post('/api/pacs/start', (req, res) => {
  const port = req.body.port || 11112;
  const result = dicom.startPACSServer(port);
  res.json(result);
});

app.post('/api/pacs/stop', (req, res) => {
  dicom.stopPACSServer();
  res.json({ success: true });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`OCT Simulation server running on http://localhost:${PORT}`);
});
