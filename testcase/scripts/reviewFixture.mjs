// The sole boundary replaced by the browser tests is the Tauri IPC transport.
export const reviewFixture = ({ sample, sizes = [12, 1, 4] }) => {
  const callbacks = new Map(),
    listeners = new Map();
  const fixtures = sizes.map((n, i) => {
    const hashes = Array.from({ length: n }, (_, j) => i + '-' + j);
    return {
      id: [80, 7, 119][i] ?? 120 + i,
      name: '分组 ' + i,
      imageCount: n,
      avgSimilarity: 95,
      representativeHash: hashes[0],
      pictureHashes: hashes,
      pictureNames: hashes.map((h) => 'DSC_' + h + '.NEF'),
      picturePaths: [],
    };
  });
  const meta = Object.fromEntries(
    fixtures.flatMap((g) =>
      g.pictureHashes.map((hash) => [
        hash,
        {
          imageWidth: hash.startsWith('2-') ? 478 : hash.startsWith('3-') ? 2100 : 1500,
          imageHeight: hash.startsWith('2-') ? 850 : 1000,
          orientation: 1,
          focusScore: hash === '1-0' ? null : 73 + Number(hash.split('-')[1]),
          focusScoreMethod: hash === '1-0' ? 'Undetected' : 'BirdRegion',
          detectionBboxes:
            hash === '1-0' ? [] : [{ x1: 0.32, y1: 0.15, x2: 0.57, y2: 0.38, confidence: 0.9 }],
          histogramR: [1, 2, 3],
          histogramG: [],
          histogramB: [],
        },
      ]),
    ),
  );
  let next = 0;
  window.qa = {
    exports: [],
    pickers: 0,
    eyeCalls: [],
    confirms: [],
    opened: [],
    emit: (event, payload) => {
      for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, payload, id });
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(fn) {
      callbacks.set(++next, fn);
      return next;
    },
    unregisterCallback(id) {
      callbacks.delete(id);
    },
    convertFileSrc: (path) => path,
    async invoke(cmd, args = {}) {
      switch (cmd) {
        case 'plugin:event|listen': {
          if (!listeners.has(args.event)) listeners.set(args.event, new Set());
          listeners.get(args.event).add(args.handler);
          return args.handler;
        }
        case 'plugin:event|unlisten':
          return listeners.get(args.event)?.delete(args.eventId);
        case 'plugin:dialog|message':
          window.qa.confirms.push(args.message);
          return window.qa.decline ? '取消' : '切换目录';
        case 'reclassify':
          window.qa.region = args;
          return;
        case 'get_folder_info':
          return { name: '晨间观鸟', path: args.path, imageCount: 17, fileCount: 17 };
        case 'process_folder':
          window.qa.opened.push(args.folderPath);
          if (args.folderPath === '/qa/离线') throw Error('找不到目录');
          if (args.folderPath === '/qa/空白') return { groups: [], totalImages: 0 };
          if (args.folderPath === '/qa/取消') {
            return new Promise((resolve) => {
              window.qa.finish = resolve;
            });
          }
          if (args.folderPath.endsWith('另一目录')) {
            const pictureHashes = Array.from({ length: 1000 }, (_, i) => 'large-' + i);
            return {
              groups: [
                {
                  ...fixtures[0],
                  pictureHashes,
                  pictureNames: pictureHashes,
                  representativeHash: pictureHashes[0],
                  imageCount: 1000,
                },
              ],
              totalImages: 1000,
            };
          }
          return { groups: fixtures, totalImages: Object.keys(meta).length };
        case 'get_batch_metadata':
          if (args.hashes?.[0] === 'large-0') {
            return Object.fromEntries(args.hashes.map((hash) => [hash, meta['0-0']]));
          }
          return meta;
        case 'get_bird_eye':
          window.qa.eyeCalls.push(args.hash);
          if (args.hash.startsWith('large-')) {
            await new Promise((resolve) => setTimeout(resolve, 45));
            return { x: 0.45, y: 0.25, confidence: 0.999 };
          }
          if (sessionStorage.waitEye) await new Promise((resolve) => { window.qa.resume = resolve; });
          if (sessionStorage.noEyeModel) throw Error('未安装鸟眼模型');
          if (args.hash === '0-0') return { x: 0.45, y: 0.25, confidence: 0.999, focusScore: 61, diameterRatio: 0.013 };
          if (args.hash === '0-1') return { x: 0.5, y: 0.25, confidence: 0.999, focusScore: 78, diameterRatio: 0.025 };
          return null;
        case 'get_image_url':
          if (args.size === 'original' && args.hash === window.qa.low) throw Error('离线');
          return sample
            ? args.hash.startsWith('2-')
              ? '/temp/qa/bird1.jpg'
              : '/temp/qa/bird0.jpg'
            : '/src/assets/app-icon.png';
        case 'plugin:fs|exists':
          return !!sessionStorage.settings;
        case 'plugin:fs|read_text_file':
          return Array.from(new TextEncoder().encode(sessionStorage.settings));
        case 'plugin:fs|write_text_file':
          sessionStorage.settings = new TextDecoder().decode(args);
          return;
        case 'cancel_processing':
          window.qa.emit('processing-progress', { state: 'cancelled' });
          window.qa.finish({ groups: [], totalImages: 0 });
          return;
        case 'plugin:updater|check':
          if (window.qa.updateError) throw new Error('HTTP 404');
          return null;
        case 'get_published_version':
          return '0.7.15';
        case 'select_export_dir':
          return window.qa.cancel ? null : '/qa/out';
        case 'export_images': {
          window.qa.exports.push(args);
          if (window.qa.slowExport) {
            window.qa.emit('export-progress', {
              current: 1,
              total: args.hashes.length,
              currentFile: 'DSC_0-1.NEF',
              elapsedMs: 100,
            });
            await new Promise((resolve) => {
              window.qa.finishExport = resolve;
            });
          }
          const failed = window.qa.exports.length === 1 ? [args.hashes[0]] : [];
          return {
            failedHashes: failed,
            failedFiles: failed.map((h) => h + ' 读取失败'),
            exportedCount: args.hashes.length - failed.length,
            totalCount: args.hashes.length,
            targetDir: args.targetDir,
          };
        }
        case 'open_export_folder':
          window.qa.receipt = true;
          return;
        case 'plugin:window|destroy':
          window.qa.closed = true;
          return;
        case 'select_folder':
          window.qa.pickers++;
          if (sessionStorage.cancelPicker) return null;
          if (window.qa.destination) return window.qa.destination;
          return sessionStorage.settings ? '/qa/另一目录' : '/qa/晨间观鸟';
        case 'plugin:app|version':
          return '0.0.0';
        case 'get_cache_size':
          return { totalSize: 0, fileCount: 0 };
        case 'regroup':
          if (window.qa.groupError) throw Error('重分组异常');
          window.qa.regroup = args;
          return { groups: fixtures.slice().reverse(), totalImages: Object.keys(meta).length };
        default:
          return null;
      }
    },
  };
};
