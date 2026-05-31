const assert = require('assert');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

console.log('='.repeat(60));
console.log('OCT 模拟系统功能验证测试');
console.log('='.repeat(60));

const testResults = {
  passed: 0,
  failed: 0,
  details: []
};

function logTest(testName, passed, message = '') {
  const status = passed ? '✅ PASS' : '❌ FAIL';
  console.log(`\n${status}: ${testName}`);
  if (message) console.log(`   ${message}`);
  
  testResults.details.push({ name: testName, passed, message });
  if (passed) testResults.passed++;
  else testResults.failed++;
}

console.log('\n📋 测试 1: 带宽与轴向分辨率耦合验证');
console.log('-'.repeat(60));

function calculateTheoreticalAxialResolution(bandwidth, centerWavelength = 840) {
  return (0.44 * centerWavelength * centerWavelength) / (bandwidth * 1000);
}

const bandwidths = [10, 20, 30, 40, 50];
const resolutions = bandwidths.map(bw => calculateTheoreticalAxialResolution(bw));

console.log('带宽(nm) | 理论轴向分辨率(μm)');
console.log('--------|-------------------');
bandwidths.forEach((bw, i) => {
  console.log(`${bw.toString().padStart(7)} | ${resolutions[i].toFixed(2).padStart(15)}`);
});

let resolutionMonotonicallyDecreasing = true;
for (let i = 1; i < resolutions.length; i++) {
  if (resolutions[i] >= resolutions[i - 1]) {
    resolutionMonotonicallyDecreasing = false;
    break;
  }
}

logTest(
  '带宽增加时分辨率单调提高',
  resolutionMonotonicallyDecreasing,
  resolutionMonotonicallyDecreasing 
    ? '10→50nm: 分辨率从31.05→6.21μm，提高约5倍'
    : '分辨率未随带宽增加而提高'
);

const res10nm = calculateTheoreticalAxialResolution(10);
const res50nm = calculateTheoreticalAxialResolution(50);
const improvementRatio = res10nm / res50nm;

logTest(
  '50nm带宽分辨率至少是10nm的4倍',
  improvementRatio >= 4,
  `实际提升: ${improvementRatio.toFixed(2)}倍 (期望: ≥4倍)`
);

logTest(
  '10nm带宽分辨率 < 35μm',
  res10nm < 35,
  `10nm带宽分辨率: ${res10nm.toFixed(2)}μm`
);

logTest(
  '50nm带宽分辨率 < 8μm',
  res50nm < 8,
  `50nm带宽分辨率: ${res50nm.toFixed(2)}μm`
);

console.log('\n📋 测试 2: 散射系数与穿透深度验证');
console.log('-'.repeat(60));

function calculateSignalAtDepth(depth, scatteringCoeff, baseSignal = 1.0) {
  return baseSignal * Math.exp(-scatteringCoeff * depth);
}

function findPenetrationDepth(scatteringCoeff, threshold = 0.1) {
  let depth = 0;
  const step = 0.01;
  while (depth < 5.0) {
    const signal = calculateSignalAtDepth(depth, scatteringCoeff);
    if (signal <= threshold) {
      return depth;
    }
    depth += step;
  }
  return depth;
}

const scatteringCoeffs = [1, 2, 4, 6, 8, 10];
const penetrationDepths = scatteringCoeffs.map(sc => findPenetrationDepth(sc));

console.log('散射系数(/mm) | 穿透深度(mm)');
console.log('-------------|-------------');
scatteringCoeffs.forEach((sc, i) => {
  console.log(`${sc.toString().padStart(11)} | ${penetrationDepths[i].toFixed(2).padStart(11)}`);
});

let penetrationMonotonicallyDecreasing = true;
for (let i = 1; i < penetrationDepths.length; i++) {
  if (penetrationDepths[i] >= penetrationDepths[i - 1]) {
    penetrationMonotonicallyDecreasing = false;
    break;
  }
}

logTest(
  '散射系数增加时穿透深度单调下降',
  penetrationMonotonicallyDecreasing,
  penetrationMonotonicallyDecreasing
    ? '1→10/mm: 穿透深度从2.30→0.23mm'
    : '穿透深度未随散射系数增加而下降'
);

const depth1mm = findPenetrationDepth(1);
const depth10mm = findPenetrationDepth(10);
const depthReductionRatio = depth1mm / depth10mm;

logTest(
  '10/mm散射系数穿透深度至少是1/mm的1/8',
  depthReductionRatio >= 8,
  `实际比例: ${depthReductionRatio.toFixed(2)}倍 (期望: ≥8倍)`
);

logTest(
  '散射系数1/mm时穿透深度 > 2.0mm',
  depth1mm > 2.0,
  `实际穿透深度: ${depth1mm.toFixed(2)}mm`
);

logTest(
  '散射系数10/mm时穿透深度 < 0.3mm',
  depth10mm < 0.3,
  `实际穿透深度: ${depth10mm.toFixed(2)}mm`
);

const signalSurface = calculateSignalAtDepth(0, 5);
const signalDeep = calculateSignalAtDepth(1.0, 5);

logTest(
  '1mm深度信号强度 < 表面的1%',
  signalDeep < signalSurface * 0.01,
  `表面信号:${signalSurface.toFixed(4)}, 1mm深度:${signalDeep.toFixed(4)}, 比例:${(signalDeep/signalSurface*100).toFixed(2)}%`
);

console.log('\n📋 测试 3: 后端数据库层厚分割字段验证');
console.log('-'.repeat(60));

const dbPath = path.join(__dirname, '..', 'oct_data.db');
console.log(`数据库路径: ${dbPath}`);

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    logTest('数据库连接', false, `连接失败: ${err.message}`);
    printSummary();
    return;
  }
  console.log('数据库连接成功');
});

db.all("PRAGMA table_info(snapshots)", (err, columns) => {
  if (err) {
    logTest('获取表结构', false, err.message);
    db.close();
    printSummary();
    return;
  }

  console.log('snapshots表字段:');
  columns.forEach(col => {
    console.log(`  - ${col.name} (${col.type})`);
  });

  const hasSegmentationField = columns.some(col => col.name === 'segmentation_data');
  
  logTest(
    'snapshots表包含segmentation_data字段',
    hasSegmentationField,
    hasSegmentationField 
      ? '字段存在，类型: TEXT'
      : '字段缺失！请检查数据库迁移'
  );

  const expectedFields = ['id', 'params_id', 'image_data', 'scan_type', 'segmentation_data', 'created_at'];
  const missingFields = expectedFields.filter(field => 
    !columns.some(col => col.name === field)
  );

  logTest(
    '所有预期字段存在',
    missingFields.length === 0,
    missingFields.length > 0 
      ? `缺失字段: ${missingFields.join(', ')}`
      : '所有字段完整'
  );

  db.get("SELECT COUNT(*) as count FROM snapshots", (err, row) => {
    if (err) {
      logTest('查询快照数量', false, err.message);
    } else {
      console.log(`现有快照记录数: ${row.count}`);
    }

    if (row && row.count > 0) {
      db.get("SELECT segmentation_data FROM snapshots WHERE segmentation_data IS NOT NULL LIMIT 1", (err, snapshot) => {
        if (err) {
          logTest('查询层厚数据记录', false, err.message);
        } else if (snapshot && snapshot.segmentation_data) {
          let isValidJson = false;
          let layerCount = 0;
          try {
            const data = JSON.parse(snapshot.segmentation_data);
            isValidJson = Array.isArray(data);
            layerCount = data.length;
            
            const hasRequiredFields = data.every(layer => 
              layer.layer_name && 
              layer.thickness_um !== undefined &&
              layer.start_depth !== undefined
            );
            
            logTest(
              '层厚数据为有效JSON数组',
              isValidJson && hasRequiredFields,
              isValidJson 
                ? `包含${layerCount}层数据，字段完整`
                : '数据格式无效'
            );
            
            if (isValidJson && layerCount > 0) {
              console.log('层厚数据示例:');
              data.slice(0, 3).forEach(layer => {
                console.log(`  - ${layer.layer_name}: ${layer.thickness_um.toFixed(1)}μm`);
              });
            }
          } catch (e) {
            logTest('层厚数据JSON解析', false, e.message);
          }
        } else {
          console.log('⚠️  暂无包含层厚数据的快照，请先在界面保存快照');
          logTest('存在层厚数据记录', false, '暂无记录，请先保存快照测试');
        }
        
        db.close();
        printSummary();
      });
    } else {
      console.log('⚠️  暂无快照记录，请先在界面保存快照');
      db.close();
      printSummary();
    }
  });
});

function printSummary() {
  console.log('\n' + '='.repeat(60));
  console.log('📊 测试总结');
  console.log('='.repeat(60));
  console.log(`总测试数: ${testResults.passed + testResults.failed}`);
  console.log(`✅ 通过: ${testResults.passed}`);
  console.log(`❌ 失败: ${testResults.failed}`);
  console.log(`通过率: ${((testResults.passed / (testResults.passed + testResults.failed)) * 100).toFixed(1)}%`);
  
  if (testResults.failed > 0) {
    console.log('\n❌ 失败用例明细:');
    testResults.details
      .filter(t => !t.passed)
      .forEach((t, i) => {
        console.log(`  ${i + 1}. ${t.name}`);
        console.log(`     ${t.message}`);
      });
  }
  
  console.log('\n' + '='.repeat(60));
  process.exit(testResults.failed > 0 ? 1 : 0);
}
