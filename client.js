window.__ModuleLoader__.load({
  id: 'dsh-harmonyos-agent',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** The id shared by the sidebar entry and the main panel it opens. */
    const PANEL_ID = 'harmony-logs'
/** The component-tree tab, beside the log tab. */
const TREE_ID = 'harmony-tree'
/** Host route that dumps the device UI tree for the tab. */
const TREE_API = '/api2/harmony/tree'
    const CODES_API = '/api2/harmony/code'
    /** Preferences route registered by lib/settingsroutes.js. */
    const SETTINGS_API = '/api2/harmony/settings'
    const CODE_ROOT_KEY = 'harmony.code.root'
    /** Dictionary namespace owned by this plugin. */
    const NS = 'harmonyLogs'
    /** Authenticated Host routes registered by this bundle's index.js. */
    const DEVICES_API = '/api2/harmony/logs/devices'
    const PREFERRED_API = '/api2/harmony/logs/preferred'
    const PROCESSES_API = '/api2/harmony/logs/processes'
    const LOGS_API = '/api2/harmony/logs'
    /** Levels in hilog order, weakest first. DevEco labels them Debug..Fatal. */
    const LEVELS = ['D', 'I', 'W', 'E', 'F']
    const LEVEL_LABELS = { D: 'Debug', I: 'Info', W: 'Warn', E: 'Error', F: 'Fatal' }
    /** Retained rows; older lines are dropped so a long session stays bounded. */
    const MAX_LINES = 4000
    /** Rows actually mounted; the retained buffer stays larger than the DOM.
     *  The default is overridden by the `panelLines` preference, fetched once
     *  below: a settings read must never block the first paint, so the value
     *  arrives late and simply re-renders. */
    let PANEL_LINES = 800
    fetch(SETTINGS_API, { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        const lines = payload?.values?.panelLines
        if (Number.isFinite(lines) && lines >= 100) PANEL_LINES = lines
      })
      .catch(() => {})
    /** How often buffered frames reach React state. */
    const FLUSH_MS = 200
    /** Delay before reconnecting a dropped capture. */
    const RETRY_MS = 1500
    /** Log font sizes offered in the panel; 32 is the default DevEco-like reading size. */
    const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32]
    const FONT_DEFAULT = 32
    const FONT_KEY = 'harmony.logs.font'
    /** Snapshots live per browser so a baseline survives panel remounts. */
    const SNAPSHOT_KEY = 'harmony.logs.snapshots'
    /** Kept snapshots; the oldest is dropped so storage stays bounded. */
    const SNAPSHOTS_MAX = 12
    // localStorage is about 5 MB per origin and shared with other keys; keep
    // our own budget so the panel cannot crowd out everyone else.
    const SNAPSHOTS_BYTES_MAX = 1_500_000
    /** Rows kept per snapshot; mirrors the live buffer bound. */
    const SNAPSHOT_LINES_MAX = 4000
    /** How often the footer device badge refreshes while its popover is closed. */
    // Closed badge: 60 s. One request per minute is enough to notice a
    // device coming or going, and it is invisible next to the log stream.
    const DEVICE_POLL_CLOSED = 60000
    /** Faster while the popover is open, where the list is being watched. */
    const DEVICE_POLL_OPEN = 5000

    /**
     * The stored log font size, or the default. Storage is best-effort: a
     * blocked localStorage must not take the panel down.
     * @returns {number}
     */
    function readFontSize() {
      try {
        const stored = Number(window.localStorage.getItem(FONT_KEY))
        if (FONT_SIZES.includes(stored)) return stored
      } catch {}
      return FONT_DEFAULT
    }

    /**
     * Remember the log font size across panel remounts.
     * @param {number} value chosen size.
     */
    function storeFontSize(value) {
      try {
        window.localStorage.setItem(FONT_KEY, String(value))
      } catch {}
    }

    /**
     * Read stored snapshots, dropping anything that is not the expected shape.
     * A blocked or corrupted store degrades to "no snapshots" rather than
     * throwing inside render.
     * @returns {{ id: string, at: string, name: string, device: string, lines: string[] }[]}
     */
    function readSnapshots() {
      try {
        const raw = window.localStorage.getItem(SNAPSHOT_KEY)
        const parsed = raw === null ? [] : JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return parsed
          .filter((entry) => entry !== null
            && typeof entry === 'object'
            && typeof entry.id === 'string'
            && typeof entry.at === 'string'
            && typeof entry.device === 'string'
            && Array.isArray(entry.lines)
            && entry.lines.every((line) => typeof line === 'string'))
          // Snapshots written before names existed keep working: name is optional.
          .map((entry) => ({ ...entry, name: typeof entry.name === 'string' ? entry.name : '' }))
      } catch {
        return []
      }
    }

    /**
     * Persist snapshots best-effort. Quota errors must not break the panel.
     * @param {object[]} snapshots list to store.
     */
    function storeSnapshots(snapshots) {
      try {
        window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(trimSnapshots(snapshots)))
      } catch {}
    }

    /**
     * Keep the newest snapshots while they fit both the count and the byte
     * budget. A single oversized snapshot is still kept: dropping it silently
     * would look like the panel lost the log.
     * @param {{ lines: string[] }[]} snapshots newest first.
     */
    function trimSnapshots(snapshots) {
      const kept = []
      let bytes = 0
      for (const entry of snapshots) {
        const size = JSON.stringify(entry).length
        if (kept.length > 0 && bytes + size > SNAPSHOTS_BYTES_MAX) break
        kept.push(entry)
        bytes += size
      }
      return kept
    }

    /** The level letter of a log row, or '' when the row has no level column. */
    function rowLevel(line) {
      const match = /\s([EWID])\s/.exec(line)
      return match === null ? '' : match[1]
    }

    /**
     * Compare-time filter: level and keyword are applied to both snapshots, so
     * "did the errors change" stays readable when the window is dominated by
     * system noise.
     * @param {string[]} lines
     * @param {'all'|'error'|'errorWarn'} level
     * @param {string} keyword
     */
    function filterSnapshotLines(lines, level, keyword) {
      const needle = keyword.trim().toLowerCase()
      return lines.filter((line) => {
        const current = rowLevel(line)
        if (level === 'error' && current !== 'E') return false
        if (level === 'errorWarn' && current !== 'E' && current !== 'W') return false
        if (needle !== '' && !line.toLowerCase().includes(needle)) return false
        return true
      })
    }

    /**
     * Compare two log snapshots as multisets of lines.
     *
     * A log is append-heavy and repeats similar lines, so a positional diff
     * reports noise; counting line occurrences answers the question that
     * matters after a fix ("did this message stop appearing?").
     * @param {{ lines: string[] }} before baseline snapshot.
     * @param {{ lines: string[] }} after snapshot to compare.
     * @returns {{ added: string[], removed: string[], same: number }}
     */
    function diffSnapshots(before, after) {
      const count = (lines) => {
        const map = new Map()
        for (const line of lines) map.set(line, (map.get(line) ?? 0) + 1)
        return map
      }
      const left = count(before.lines)
      const right = count(after.lines)
      const added = []
      const removed = []
      let same = 0
      for (const [line, occurrences] of right) {
        const before_count = left.get(line) ?? 0
        same += Math.min(occurrences, before_count)
        for (let index = before_count; index < occurrences; index += 1) added.push(line)
      }
      for (const [line, occurrences] of left) {
        const after_count = right.get(line) ?? 0
        for (let index = after_count; index < occurrences; index += 1) removed.push(line)
      }
      return { added, removed, same }
    }

    const zh = {
      panel: 'hilog',
      treeTab: '组件树',
      treeRefresh: '刷新',
      treeBounds: '坐标',
      treeLoading: '正在读取界面树…',
    treeEmpty: '没有已连接的设备',
    treeTappable: '点按手机',
    treeTapHint: '点击这一行 → 在手机上点按该控件',
    treeDevice: '设备',
    treeNoBounds: '这个节点没有可用的位置（bounds），无法点按',
      treeSummary: '{n} 个节点 · 最深 {d} 层',
      treeTruncated: '只显示前 {n} 个',
      treeTapDone: '已点击 {type}',
      title: 'hilog 日志',
      device: '设备',
      devicesNone: '无设备',
      refreshDevices: '刷新设备',
      process: '进程',
      allProcesses: '全部进程',
      refreshProcesses: '刷新进程列表',
      level: '级别',
      allLevels: '全部级别',
      filter: '过滤器',
      filterTag: '标签',
      filterTagHint: 'tag 或 domain',
      filterInclude: '包含',
      filterIncludeHint: '日志行必须包含',
      filterExclude: '排除',
      filterExcludeHint: '日志行不能包含',
      filterApply: '应用',
      filterClear: '清除',
      search: '搜索',
      searchPlaceholder: '在日志中搜索',
      matchCase: '匹配大小写',
      regex: '正则表达式',
      prevMatch: '上一处',
      nextMatch: '下一处',
      noMatch: '无匹配',
      invalidRegex: '正则无效',
      pause: '暂停',
      resume: '继续',
      scrollEnd: '滚动到底部',
      softWrap: '自动换行',
      compact: '紧凑视图',
      standard: '标准视图',
      save: '保存',
      snapshot: '快照',
      compare: '对比',
      snapshotSaved: '已保存快照（{n} 行）',
      snapshotsNone: '还没有快照。点「快照」把当前日志存一份，等复现后再对比。',
      compareTitle: '对比两份快照',
      snapshotListHint: '给快照起个名字，或者导出成文件留给别人。',
      snapshotRename: '改名',
      snapshotRenameSave: '保存',
      snapshotNamePlaceholder: '例如：复现前 / 登录后',
      snapshotExport: '导出',
      snapshotDelete: '删除',
      compareBase: '基准',
      compareTarget: '当前',
      compareRun: '开始对比',
      compareLevel: '级别',
      levelAll: '全部',
      levelError: '仅错误',
      levelErrorWarn: '错误+警告',
      compareKeyword: '关键字',
      compareKeywordPlaceholder: '只对比包含该文字的日志行',
      diffFiltered: '过滤后：底 {base} 行 / 目标 {target} 行',
      compareClose: '收起',
      diffSummary: '新增 {added} 行，消失 {removed} 行，相同 {same} 行',
      diffIdentical: '两份快照完全一致。',
      diffTruncated: '（只显示前 {n} 行差异）',
      clear: '全部清除',
      fontSize: '字号',
      'col.time': '时间',
      'col.pid': '进程',
      'col.tid': '线程',
      'col.level': '级别',
      'col.tag': '标签',
      'col.message': '消息',
      'status.idle': '未开始',
      'status.connecting': '连接中…',
      'status.live': '实时跟随',
      'status.paused': '已暂停',
      'status.reconnecting': '连接中断，正在重连…',
      'status.error': '读取失败',
      'status.unavailable': '日志服务未加载',
      'empty.none': '暂无日志',
      'empty.noneHint': '设备产生新日志时会出现在这里。',
      'empty.noDevice': '未检测到设备',
      'empty.noDeviceHint': '连接真机或启动模拟器后点「刷新设备」。',
      'empty.unavailable': '日志服务未加载',
      'empty.unavailableHint': '插件已更新，但宿主仍在运行旧代码：重启 DeepSeek Harness 后即可读取日志。',
      'empty.filtered': '没有符合筛选条件的日志',
      'empty.filteredHint': '放宽级别、进程或过滤器条件。',
      'error.devices': '读取设备列表失败',
      'error.processes': '读取进程列表失败',
      'error.save': '保存失败，请手动选择日志文本复制。',
      'foot.total': '共 {n} 条',
      'foot.shown': '显示 {n} 条',
      'foot.retained': '{n} 条已保留',
      devicesEntry: '鸿蒙设备',
      jumpSaved: '已记下位置：{path}:{line}，打开代码面板即跳过去',
      devicesLabel: '鸿蒙',
      devicesTitle: '设备',
      devicesCount: '{n} 台在线',
      devicesEmpty: '还没有设备连接',
      devicesHint: '用 hdc 或 DevEco 连上设备，这里会自动出现',
      devicesDefault: '默认',
      devicesPreferred: '上次使用',
      devicesUseThis: '点一下改用这台',
      devicesConnected: '在线',
      devicesApi: 'API {v}',
      devicesBattery: '电量 {v}%',
      devicesTemp: '{v}°C',
      devicesMemory: '内存 {used}/{total}G',
      devicesStorage: '存储 {v}%',
      devicesCharging: '充电中',
      devicesDischarging: '放电中',
      devicesFull: '已充满',
      devicesFoot: '不带 device 参数时默认使用第一台',
      codePanel: '代码',
      codeRoot: '工程目录',
      codeLoad: '加载',
      codeHint: '填工程根目录后点「加载」：左边是文件树，右边是源码。只读，改不了。',
      codeEmpty: '没有可选的文件',
      codeTooLarge: '文件太大，只显示前一部分',
      codeTruncated: '文件太多，只列出前 3000 项',
      codeFind: '找符号',
      codeFindHint: '输入类名或函数名，回车搜索',
      codeNoSymbols: '没有匹配的声明',
      settingsNav: 'HarmonyOS',
      settingsTitle: 'HarmonyOS 设置',
      settingsIntro: '这些只是默认值，调用里写明的参数优先。',
      settingsSave: '保存',
      settingsSuggest: '智能默认',
      settingsSuggestHint: '按当前环境猜出工程目录、SDK 目录和 hvigor 缓存策略，只填你还没设置过的项',
      settingsSuggested: '已按环境填好',
      settingsSuggestNone: '没有可推断的项（都已设置过）',
      settingsSaving: '保存中…',
      settingsSaved: '已保存，下一次调用开始生效',
      settingsSaveFailed: '保存失败',
      settingsLoadFailed: '读取设置失败',
      settingsLoading: '读取中…',
      settingsFile: '设置文件',
      settingsGroupProject: '工程',
      settingsProjectDir: '默认工程目录',
      settingsProjectDirHint: '开新任务时默认打开哪个工程',
      settingsApiSdkRoot: 'SDK 类型定义目录',
      settingsApiSdkRootHint: '查「这个接口哪个版本才有」时读这里的类型定义',
      settingsGroupBuild: '构建',
      settingsHvigorCache: 'hvigor 缓存',
      settingsHvigorCacheHint: '和 DevEco 共用缓存，构建更快；隔离更干净但慢一些',
      settingsBuildTimeout: '构建超时（分钟）',
      settingsBuildTimeoutHint: '一次构建最多等多久',
      settingsGroupLogs: '日志',
      settingsLogsSeconds: '默认抓取窗口（秒）',
      settingsLogsSecondsHint: '抓日志默认往回看几秒',
      settingsLogsView: '默认视图',
      settingsLogsViewHint: '先看摘要，还是直接看原始日志',
      settingsDevicePoll: '设备徽标刷新（秒）',
      settingsDevicePollHint: '没打开面板时，多久查一次设备有没有插上；插拔不频繁可以调大',
      settingsLogsAppOnly: '日志只看该应用',
      settingsLogsAppOnlyHint: '给了 bundleName 时解析它的 pid，只留这个进程的行；关掉退回按包名子串匹配',
      settingsPanelLines: '面板行数上限',
      settingsPanelLinesHint: '面板最多挂多少行；行数越大越占内存，调试长日志时可临时调大',
      settingsHdcSource: '用哪个 hdc',
      settingsHdcSourceHint: '保持默认就好。换别的会用另一份 hdc，DevEco 的连接会断一下。',
      settingsOption_hdcSource_auto: '自动（不打断 DevEco）',
      settingsOption_hdcSource_server: '当前正在运行的',
      settingsOption_hdcSource_sdk: 'SDK 自带的',
      settingsOption_hdcSource_newest: '新版 DevEco 自带的',
      settingsOption_hvigorCache_auto: 'auto（推荐）',
      settingsOption_hvigorCache_shared: 'shared（总是共用）',
      settingsOption_hvigorCache_isolated: 'isolated（总是隔离）',
      settingsOption_logsView_summary: 'summary（摘要）',
      settingsOption_logsView_raw: 'raw（原文）',
      settingsChangelog: '更新日志',
      settingsIssues: '提交问题',
    }

    const en = {
      panel: 'hilog',
      treeTab: 'Components',
      treeRefresh: 'Refresh',
      treeBounds: 'Bounds',
      treeLoading: 'Reading the component tree…',
    treeEmpty: 'No device attached',
    treeTappable: 'tap phone',
    treeTapHint: 'Click a row to tap that control on the phone',
    treeDevice: 'Device',
    treeNoBounds: 'This node has no usable bounds; cannot tap it',
      treeSummary: '{n} nodes · depth {d}',
      treeTruncated: 'showing the first {n}',
      treeTapDone: 'Tapped {type}',
      title: 'hilog logs',
      device: 'Device',
      devicesNone: 'No device',
      refreshDevices: 'Refresh devices',
      process: 'Process',
      allProcesses: 'All processes',
      refreshProcesses: 'Refresh process list',
      level: 'Level',
      allLevels: 'All levels',
      filter: 'Filter',
      filterTag: 'Tag',
      filterTagHint: 'tag or domain',
      filterInclude: 'Include',
      filterIncludeHint: 'Line must contain',
      filterExclude: 'Exclude',
      filterExcludeHint: 'Line must not contain',
      filterApply: 'Apply',
      filterClear: 'Clear',
      search: 'Search',
      searchPlaceholder: 'Search in logs',
      matchCase: 'Match case',
      regex: 'Regex',
      prevMatch: 'Previous match',
      nextMatch: 'Next match',
      noMatch: 'No match',
      invalidRegex: 'Invalid regex',
      pause: 'Pause',
      resume: 'Resume',
      scrollEnd: 'Scroll to end',
      softWrap: 'Soft-wrap',
      compact: 'Compact view',
      standard: 'Standard view',
      save: 'Save',
      snapshot: 'Snapshot',
      compare: 'Compare',
      snapshotSaved: 'Snapshot saved ({n} lines)',
      snapshotsNone: 'No snapshots yet. Take one before reproducing, another after, then compare.',
      compareTitle: 'Compare two snapshots',
      snapshotListHint: 'Name a snapshot, or export it to hand the log to someone else.',
      snapshotRename: 'Rename',
      snapshotRenameSave: 'Save',
      snapshotNamePlaceholder: 'e.g. before repro / after login',
      snapshotExport: 'Export',
      snapshotDelete: 'Delete',
      compareBase: 'Baseline',
      compareTarget: 'Current',
      compareRun: 'Compare',
      compareLevel: 'Level',
      levelAll: 'All',
      levelError: 'Errors',
      levelErrorWarn: 'Errors + warnings',
      compareKeyword: 'Keyword',
      compareKeywordPlaceholder: 'compare only lines containing this text',
      diffFiltered: 'After filter: base {base} lines / target {target} lines',
      compareClose: 'Hide',
      diffSummary: '{added} new lines, {removed} gone, {same} unchanged',
      diffIdentical: 'Both snapshots are identical.',
      diffTruncated: '(showing the first {n} differing lines)',
      clear: 'Clear all',
      fontSize: 'Font size',
      'col.time': 'Time',
      'col.pid': 'PID',
      'col.tid': 'TID',
      'col.level': 'Lvl',
      'col.tag': 'Tag',
      'col.message': 'Message',
      'status.idle': 'Idle',
      'status.connecting': 'Connecting…',
      'status.live': 'Following live',
      'status.paused': 'Paused',
      'status.reconnecting': 'Disconnected, reconnecting…',
      'status.error': 'Read failed',
      'status.unavailable': 'Log service not loaded',
      'empty.none': 'No logs yet',
      'empty.noneHint': 'New device logs appear here.',
      'empty.noDevice': 'No device detected',
      'empty.noDeviceHint': 'Connect a device or start an emulator, then refresh.',
      'empty.unavailable': 'Log service not loaded',
      'empty.unavailableHint': 'The plugin was updated but the host still runs the old code. Restart DeepSeek Harness to read logs.',
      'empty.filtered': 'No logs match the filters',
      'empty.filteredHint': 'Enable more levels or relax the process and filter settings.',
      'error.devices': 'Could not read the device list',
      'error.processes': 'Could not read the process list',
      'error.save': 'Save failed; select and copy the log text manually.',
      'foot.total': '{n} total',
      'foot.shown': '{n} shown',
      'foot.retained': '{n} retained',
      devicesEntry: 'HarmonyOS devices',
      jumpSaved: 'Saved {path}:{line} — the code panel opens there',
      devicesLabel: 'HarmonyOS',
      devicesTitle: 'Devices',
      devicesCount: '{n} online',
      devicesEmpty: 'No device connected',
      devicesHint: 'Connect one with hdc or DevEco and it shows up here',
      devicesDefault: 'default',
      devicesPreferred: 'last used',
      devicesUseThis: 'click to make this the default',
      devicesConnected: 'online',
      devicesApi: 'API {v}',
      devicesBattery: '{v}% battery',
      devicesTemp: '{v}°C',
      devicesMemory: 'RAM {used}/{total}G',
      devicesStorage: 'Disk {v}%',
      devicesCharging: 'charging',
      devicesDischarging: 'discharging',
      devicesFull: 'full',
      devicesFoot: 'The first device is used when device is omitted',
      codePanel: 'Code',
      codeRoot: 'Project root',
      codeLoad: 'Load',
      codeHint: 'Point at a project root and press Load: files on the left, source on the right. Read-only.',
      codeEmpty: 'No files to show',
      codeTooLarge: 'File is large — showing the first part only',
      codeTruncated: 'Too many files — listing the first 3000 entries',
      codeFind: 'Find symbol',
      codeFindHint: 'Type a class or function name, then Enter',
      codeNoSymbols: 'No matching declaration',
      settingsNav: 'HarmonyOS',
      settingsTitle: 'HarmonyOS settings',
      settingsIntro: 'Defaults only — anything passed explicitly still wins.',
      settingsSave: 'Save',
      settingsSuggest: 'Smart defaults',
      settingsSuggestHint: 'Guess the project, SDK directory and hvigor cache strategy from this machine, filling only the rows you never set',
      settingsSuggested: 'Filled from this machine',
      settingsSuggestNone: 'Nothing to infer — every row is already set',
      settingsSaving: 'Saving…',
      settingsSaved: 'Saved — applies to the next call',
      settingsSaveFailed: 'Could not save',
      settingsLoadFailed: 'Could not load settings',
      settingsLoading: 'Loading…',
      settingsFile: 'Settings file',
      settingsGroupProject: 'Project',
      settingsProjectDir: 'Default project directory',
      settingsProjectDirHint: 'Which project a new task opens by default',
      settingsApiSdkRoot: 'SDK type definitions',
      settingsApiSdkRootHint: 'Read when checking which API level introduced an interface',
      settingsGroupBuild: 'Build',
      settingsHvigorCache: 'hvigor cache',
      settingsHvigorCacheHint: 'Share the warm cache with DevEco (faster); isolated is cleaner but slower',
      settingsBuildTimeout: 'Build timeout (minutes)',
      settingsBuildTimeoutHint: 'How long one build may take',
      settingsGroupLogs: 'Logs',
      settingsLogsSeconds: 'Default capture window (s)',
      settingsLogsSecondsHint: 'How far back a log capture looks',
      settingsLogsView: 'Default view',
      settingsLogsViewHint: 'Summary first, or the raw lines',
      settingsDevicePoll: 'Device badge refresh (s)',
      settingsDevicePollHint: 'How often to look for attached devices while the popover is closed',
      settingsLogsAppOnly: "Logs: only this app's process",
      settingsLogsAppOnlyHint: "When a bundleName is given, resolve its pid and keep only that process's lines; off falls back to substring matching",
      settingsPanelLines: 'Panel row limit',
      settingsPanelLinesHint: 'How many rows the panel keeps mounted; larger uses more memory, raise it when chasing long logs',
      settingsHdcSource: 'Which hdc',
      settingsHdcSourceHint: 'Leave it alone unless you need a specific hdc. Other choices drop DevEco\'s connection once.',
      settingsOption_hdcSource_auto: 'Auto (keep DevEco connected)',
      settingsOption_hdcSource_server: 'The one already running',
      settingsOption_hdcSource_sdk: 'From the SDK',
      settingsOption_hdcSource_newest: 'From the newest DevEco',
      settingsOption_hvigorCache_auto: 'auto (recommended)',
      settingsOption_hvigorCache_shared: 'shared (always)',
      settingsOption_hvigorCache_isolated: 'isolated (always)',
      settingsOption_logsView_summary: 'summary',
      settingsOption_logsView_raw: 'raw',
      settingsChangelog: 'Changelog',
      settingsIssues: 'Report an issue',
    }

    const DICTIONARIES = { zh, en }

    /**
     * One row model for a frame. Continuations carry no prefix and are folded
     * into the previous row at ingest instead of becoming a row.
     * @param {object} frame parsed frame.
     * @param {number} id monotonic row id.
     * @returns {object}
     */
    function toRow(frame, id) {
      return {
        id,
        time: frame.time ?? '',
        level: frame.level ?? '',
        pid: frame.pid ?? 0,
        tid: frame.tid ?? 0,
        domain: frame.domain ?? '',
        tag: frame.tag ?? '',
        message: frame.message ?? '',
      }
    }

    /**
     * The plain-text form of a row, used by Save.
     * @param {object} row row model.
     * @returns {string}
     */
    function rowText(row) {
      return `${row.time} ${String(row.pid).padStart(5)} ${String(row.tid).padStart(5)} ${row.level || '?'} ${row.domain}/${row.tag}: ${row.message}`
    }

    /**
     * Message text over the injected `t` seat, falling back to the Chinese
     * dictionary so a missing seat still shows readable copy.
     * @param {((key: string) => string) | undefined} injected slot translator.
     * @returns {(key: string, vars?: Record<string, string | number>) => string}
     */
    function translator(injected) {
      return (key, vars) => {
        const fromSlot = typeof injected === 'function' ? injected(key) : undefined
        const text = typeof fromSlot === 'string' && fromSlot !== key ? fromSlot : (zh[key] ?? key)
        if (vars === undefined) return text
        return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match))
      }
    }

    /** One stylesheet for panel and footer badge; both live under different slot roots. */
    const STYLE_ID = 'harmony-ui-style'
    const CSS = [
      '.hl-page{box-sizing:border-box;height:100%;color:var(--dsw-alias-label-primary);flex-direction:column;gap:10px;display:flex;overflow:hidden;padding:0 clamp(16px,2.4vw,32px) 16px;--hl-cols:132px 52px 52px 16px minmax(140px,260px) minmax(0,1fr)}',
      ".hl-page[data-compact='true']{--hl-cols:132px 16px minmax(120px,220px) minmax(0,1fr)}",
      '.hl-head{flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding-top:20px;display:flex}',
      "[data-platform='darwin'] .hl-head{padding-top:calc(20px + var(--dsh-frame-top-clearance,0px))}",
      '.hl-heading{min-width:0;max-width:100%;align-items:baseline;gap:10px;display:flex;flex-wrap:wrap}',
      '.hl-title{margin:0;font-size:18px;font-weight:500;line-height:26px}',
      '.hl-intro{color:var(--dsw-alias-label-secondary);align-items:center;gap:6px;margin:0;font-size:12px;line-height:20px;display:flex;flex-wrap:wrap}',
      '.hl-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:none}',
      '.hl-dot-live{background:var(--dsw-alias-state-success-primary)}',
      '.hl-dot-connecting,.hl-dot-reconnecting{background:var(--dsw-alias-state-warn-primary)}',
      '.hl-dot-error,.hl-dot-unavailable{background:var(--dsw-alias-state-error-primary)}',
      '.hl-control{box-sizing:border-box;height:28px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;font:inherit;font-size:12px;padding:0 8px}',
      '.hl-control:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.hl-control:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}',
      '.hl-control:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      ".hl-control[aria-pressed='true']{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}",
      '.hl-icon-btn{width:28px;padding:0;justify-content:center;align-items:center;display:inline-flex}',
      '.hl-filterbar,.hl-actionbar{align-items:center;gap:6px;display:flex;flex-wrap:wrap}',
      '.hl-filterbar{row-gap:8px}',
      '.hl-select{max-width:220px;min-width:96px}',
      '.hl-process-select{max-width:230px}',
      '.hl-search{flex:1;min-width:160px;max-width:420px}',
      '.hl-search-wrap{flex:1;min-width:220px;max-width:560px;align-items:center;gap:4px;display:flex}',
      '.hl-search-wrap .hl-search{flex:1}',
      '.hl-count{color:var(--dsw-alias-label-tertiary);min-width:52px;font-size:12px;text-align:right;white-space:nowrap}',
      '.hl-count-invalid{color:var(--dsw-alias-state-error-primary)}',
      '.hl-pop{position:relative;display:inline-flex}',
      '.hl-menu{background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;flex-direction:column;gap:2px;min-width:200px;padding:8px;display:flex;position:absolute;top:calc(100% + 4px);left:0;z-index:20}',
      '.hl-menu-right{left:auto;right:0}',
      '.hl-menu-title{color:var(--dsw-alias-label-tertiary);margin:2px 4px 4px;font-size:11px;line-height:16px}',
      '.hl-check{color:var(--dsw-alias-label-primary);align-items:center;gap:8px;border-radius:4px;padding:3px 4px;font-size:12px;line-height:18px;display:flex;cursor:pointer}',
      '.hl-check:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.hl-check input{margin:0}',
      '.hl-check .hl-lv{width:10px}',
      '.hl-lv{font-weight:600;text-align:center}',
      "[data-level='D'].hl-lv{color:var(--dsw-alias-state-business-primary)}",
      "[data-level='I'].hl-lv{color:var(--dsw-alias-state-success-primary)}",
      "[data-level='W'].hl-lv{color:var(--dsw-alias-state-warn-primary)}",
      "[data-level='E'].hl-lv,[data-level='F'].hl-lv{color:var(--dsw-alias-state-error-primary)}",
      '.hl-field{flex-direction:column;gap:4px;margin:2px 4px 6px;display:flex}',
      '.hl-field label{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.hl-field input{box-sizing:border-box;height:26px;width:100%;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:5px;font:inherit;font-size:12px;padding:0 6px}',
      '.hl-menu-actions{border-top:1px solid var(--dsw-alias-border-l1);justify-content:flex-end;gap:6px;margin-top:4px;padding-top:8px;display:flex}',
      '.hl-font{color:var(--dsw-alias-label-secondary);align-items:center;gap:6px;font-size:12px;display:inline-flex}',
      '.hl-font select{height:26px}',
      '.hl-headrow{box-sizing:border-box;color:var(--dsw-alias-label-tertiary);border-bottom:1px solid var(--dsw-alias-border-l1);grid-template-columns:var(--hl-cols);gap:8px;padding:0 10px 4px;font-size:clamp(11px,calc(var(--hl-font,32px) * .42),16px);line-height:1.6;display:grid}',
      '.hl-surface{min-height:0;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;flex:1;overflow:auto;font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:var(--hl-font,32px);line-height:calc(var(--hl-font,32px) * 1.45)}',
      '.hl-row{display:grid;grid-template-columns:var(--hl-cols);gap:8px;padding:0 10px;white-space:nowrap;user-select:text;align-items:start}',
      '.hl-row:hover{background:var(--dsw-alias-bg-layer-2)}',
      ".hl-page[data-wrap='true'] .hl-row{white-space:pre-wrap}",
      ".hl-page[data-wrap='true'] .hl-cell{white-space:pre-wrap;overflow-wrap:anywhere;text-overflow:clip}",
      '.hl-cell{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.hl-time,.hl-pid,.hl-tid{color:var(--dsw-alias-label-tertiary)}',
      ".hl-row[data-level='D']{color:var(--dsw-alias-label-secondary)}",
      ".hl-row[data-level='W']{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,transparent)}",
      ".hl-row[data-level='W'] .hl-lv,.hl-row[data-level='W'] .hl-cell-msg{color:var(--dsw-alias-state-warn-primary)}",
      ".hl-row[data-level='E'],.hl-row[data-level='F']{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}",
      ".hl-row[data-level='E'] .hl-lv,.hl-row[data-level='F'] .hl-lv,.hl-row[data-level='E'] .hl-cell-msg,.hl-row[data-level='F'] .hl-cell-msg{color:var(--dsw-alias-state-error-primary)}",
      '.hl-cell-tag{color:var(--dsw-alias-label-secondary)}',
      '.hl-mark{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 32%,transparent);border-radius:2px;color:inherit}',
      '.hl-mark-active{background:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-bg-base)}',
      '.hl-empty{height:100%;color:var(--dsw-alias-label-tertiary);flex-direction:column;justify-content:center;align-items:center;gap:6px;padding:24px;display:flex;text-align:center;font-family:var(--dsw-font-family,system-ui)}',
      '.hl-empty p{margin:0;font-size:13px;line-height:20px}',
      '.hl-empty .hl-empty-title{color:var(--dsw-alias-label-secondary);font-size:14px;line-height:22px}',
      '.hl-foot{color:var(--dsw-alias-label-tertiary);justify-content:space-between;align-items:center;gap:12px;min-height:20px;font-size:12px;line-height:20px;display:flex}',
      '.hl-foot-error{color:var(--dsw-alias-state-error-primary)}',
      '.hl-compare{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:10px;flex-direction:column;gap:8px;max-height:52%;padding:12px;display:flex}',
      '.hl-compare-head{justify-content:space-between;align-items:center;gap:10px;display:flex;flex-wrap:wrap}',
      '.hl-compare-title{margin:0;font-size:13px;font-weight:500;line-height:20px}',
      '.hl-snap-list{border-top:1px solid var(--dsw-alias-border-l2);flex-direction:column;gap:4px;padding-top:8px;display:flex;overflow-y:auto}',
      '.hl-snap-row{align-items:center;gap:8px;padding:2px 0;display:flex}',
      '.hl-snap-name{flex:0 0 auto;font-size:12.5px;font-weight:500;max-width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.hl-snap-meta{color:var(--dsw-alias-label-secondary);flex:1 1 auto;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.hl-snap-actions{flex:0 0 auto;gap:4px;display:flex}',
      '.hl-snap-input{min-width:140px}',
      '.hl-compare-row{align-items:center;gap:6px;display:flex;flex-wrap:wrap}',
      '.hl-compare-hint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}',
      '.hl-diff{min-height:64px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;flex:1;overflow:auto;padding:8px;font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:12px;line-height:1.55;white-space:pre-wrap}',
      '.hl-diff-add{color:var(--dsw-alias-state-success-primary)}',
      '.hl-diff-del{color:var(--dsw-alias-state-error-primary)}',
      ".hd-host{position:relative;display:flex;align-items:center;justify-content:center;margin-left:6px}",
      ".hd-entry{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:6px;width:32px;height:32px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background-color .12s ease,color .12s ease}",
      ".hd-entry:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}",
      ".hd-entry:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}",
      ".hd-entry[data-wide]{width:auto;padding:0 6px;justify-content:flex-start}",
      ".hd-glyph{display:block;flex:none}",
      ".hd-label{font-size:12px;line-height:16px;white-space:nowrap}",
      ".hd-pill{flex:none;min-width:15px;height:15px;padding:0 4px;border-radius:8px;background:var(--dsw-alias-state-success-primary);color:#fff;font:600 9.5px/15px system-ui,sans-serif;text-align:center}",
      ".hd-entry[data-tone='error'] .hd-pill{background:var(--dsw-alias-state-error-primary)}",
      ".hd-entry[data-tone='idle'] .hd-pill{display:none}",
      ".hd-entry[data-tone='idle'] .hd-dot{display:block}",
      ".hd-dot{display:none;position:absolute;top:3px;right:3px;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);box-shadow:0 0 0 2px var(--dsw-specific-sidebar-fill,transparent);pointer-events:none}",
      ".hd-entry:not([data-wide]) .hd-pill{position:absolute;top:-2px;right:-2px;box-shadow:0 0 0 2px var(--dsw-specific-sidebar-fill,transparent)}",
      ".hd-entry[data-wide] .hd-pill{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);box-shadow:none}",
      ".hd-entry[data-wide][data-tone='ok'] .hd-pill{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 22%,transparent);color:var(--dsw-alias-state-success-primary)}",
      ".hd-pop{position:fixed;z-index:1000;width:320px;max-width:calc(100vw - 24px);padding:0;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-overlay);box-shadow:0 16px 40px rgba(0,0,0,.34),0 2px 8px rgba(0,0,0,.18);overflow:hidden;color:var(--dsw-alias-label-primary);font:12px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;animation:hd-pop-in .12s ease-out}",
      "@keyframes hd-pop-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}",
      ".hd-pop-head{display:flex;align-items:center;gap:6px;padding:10px 8px 8px 12px}",
      ".hd-pop-title{font-size:12px;font-weight:600;letter-spacing:.01em}",
      ".hd-pop-count{color:var(--dsw-alias-label-secondary);font-size:11px}",
      ".hd-refresh{margin-left:auto;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}",
      ".hd-refresh:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}",
      ".hd-list{list-style:none;margin:0;padding:0 6px 6px;display:flex;flex-direction:column;gap:2px;max-height:300px;overflow:auto}",
      ".hd-item{display:flex;align-items:flex-start;gap:8px;padding:8px;border-radius:8px}",
      ".hd-item:hover{background:var(--dsw-alias-bg-layer-2)}",
      ".hd-item{cursor:pointer}",
      ".hd-item-default{cursor:default;background:var(--dsw-alias-bg-layer-2)}",
      ".hd-item-default .hd-tag{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}",
      ".hd-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}",
      ".hd-line{display:flex;align-items:baseline;gap:6px;min-width:0}",
      ".hd-model{flex:none;font-size:12.5px;font-weight:600;letter-spacing:-.01em}",
      ".hd-id{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px}",
      ".hd-tag{flex:none;height:15px;padding:0 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font:9.5px/13px system-ui,sans-serif}",
      ".hd-chips{display:flex;flex-wrap:wrap;gap:4px}",
      ".hd-chip{height:17px;padding:0 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:10px/17px system-ui,sans-serif;white-space:nowrap}",
      ".hd-os{color:var(--dsw-alias-label-secondary);font-size:10px;opacity:.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".hd-state{flex:none;display:inline-flex;align-items:center;gap:5px;margin-top:2px;color:var(--dsw-alias-label-secondary);font-size:10px}",
      ".hd-state::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}",
      ".hd-empty{padding:18px 16px;text-align:center;color:var(--dsw-alias-label-secondary)}",
      ".hd-empty-title{margin-bottom:3px;color:var(--dsw-alias-label-primary);font-size:12px}",
      ".hd-hint{font-size:11px;line-height:17px;opacity:.85}",
      ".hd-foot{padding:7px 12px;border-top:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:10.5px}",
      ".hd-error{color:var(--dsw-alias-state-error-primary)}",
      ".cd-wrap{display:flex;flex-direction:column;height:100%;min-height:0;font-size:12px}",
      ".cd-bar{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);flex-wrap:wrap}",
      ".cd-input{flex:1 1 260px;min-width:180px;height:26px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:11.5px}",
      ".cd-btn{height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:11.5px;cursor:pointer}",
      ".cd-body{flex:1;display:flex;min-height:0}",
      ".cd-tree{width:38%;min-width:200px;max-width:420px;overflow:auto;border-right:1px solid var(--dsw-alias-border-l1);padding:4px 0}",
      ".cd-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;line-height:20px;padding:0 10px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".cd-item:hover{background:var(--dsw-alias-bg-layer-2)}",
      ".cd-item[data-dir=true]{color:var(--dsw-alias-label-secondary);cursor:default}",
      ".cd-item[data-active=true]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary)}",
      ".cd-view{flex:1;display:flex;flex-direction:column;min-width:0}",
      ".cd-path{padding:5px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".hl-src{padding:0;border:0;background:none;color:var(--dsw-alias-brand-primary);font:inherit;cursor:pointer;text-decoration:underline dotted;text-underline-offset:2px}",
      ".hl-src:hover{text-decoration-style:solid}",
      ".hl-jump{padding:4px 10px;font-size:11.5px;color:var(--dsw-alias-label-secondary);border-top:1px solid var(--dsw-alias-border-l1)}",
      ".cd-code{flex:1;margin:0;padding:10px 12px 10px 0;overflow:auto;counter-reset:cdline;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:18px;color:var(--dsw-alias-label-primary);white-space:pre}",
      ".cd-line{display:block;position:relative;min-height:18px;padding-left:46px;counter-increment:cdline}",
      ".cd-line::before{content:counter(cdline);position:absolute;left:0;width:34px;text-align:right;color:var(--dsw-alias-label-secondary);opacity:.5}",
      ".cd-line-hit{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent)}",
      ".cd-note{color:var(--dsw-alias-label-secondary);font-style:italic}",
      ".hl-ets{flex:1;min-height:0;overflow:auto;background:var(--dsw-alias-bg-layer-1)}",
      ".cd-tok-keyword{color:#8250df}",
      ".cd-tok-string{color:#0a7d4f}",
      ".cd-tok-comment{color:#8b949e;font-style:italic}",
      ".cd-tok-number{color:#b35900}",
      ".cd-tok-decorator{color:#cf222e}",
      ".cd-tok-type{color:#0550ae}",
      ".cd-tok-op{color:var(--dsw-alias-label-secondary)}",
      "@media (prefers-color-scheme: dark){.cd-tok-keyword{color:#c792ea}.cd-tok-string{color:#a5d6a7}.cd-tok-comment{color:#7d8590}.cd-tok-number{color:#f2b56b}.cd-tok-decorator{color:#ff7b72}.cd-tok-type{color:#79c0ff}}",
      ".cd-hint{padding:16px;color:var(--dsw-alias-label-secondary);line-height:20px}",
      ".cd-error{padding:10px 12px;color:var(--dsw-alias-state-error-primary);line-height:19px}",
      ".cd-sym{border-bottom:1px solid var(--dsw-alias-border-l1);max-height:132px;overflow:auto}",
      ".cd-symrow{display:flex;gap:8px;padding:2px 10px;font-size:11px;cursor:pointer;color:var(--dsw-alias-label-primary)}",
      ".cd-symrow:hover{background:var(--dsw-alias-bg-layer-2)}",
      '.hs-page{box-sizing:border-box;min-height:0;flex:1 1 auto;overflow-y:auto;overflow-x:hidden;padding:4px clamp(16px,2.4vw,32px) 40px;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:12px}',
      '.hs-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}',
      '.hs-title{font-size:15px;font-weight:600;margin-bottom:4px}',
      '.hs-hint{font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-secondary)}',
      '.hs-group{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-layer-1)}',
      '.hs-group-title{padding:8px 12px;font-size:12px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.hs-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:7px 12px}',
      '.hs-row+.hs-row{border-top:1px solid var(--dsw-alias-border-l1)}',
      '.hs-label{min-width:0;display:flex;flex-direction:column;gap:3px}',
      '.hs-name{font-size:13px}',
      '.hs-input{box-sizing:border-box;min-width:220px;padding:6px 8px;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:6px}',
      '.hs-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
      '.hs-input-narrow{min-width:0;width:210px}',
      '.hs-check{display:inline-flex;align-items:center;justify-content:flex-end;width:210px}',
      '.hs-check input{width:16px;height:16px;margin:0;cursor:pointer;accent-color:var(--dsw-alias-brand-primary)}',
      '.hs-actions{display:flex;align-items:center;gap:10px}',
      '.hs-text-button{height:26px;padding:0 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}',
      '.hs-text-button:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.hs-text-button:disabled{opacity:.5;cursor:default}',
      '.hs-save-icon{width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;padding:0;border-radius:7px;cursor:pointer;color:var(--dsw-specific-sidebar-fill,#fff);background:var(--dsw-alias-brand-primary);border:1px solid transparent}',
      '.hs-save-icon:hover:not([disabled]){filter:brightness(1.08)}',
      '.hs-save-icon[disabled]{opacity:.35;cursor:default}',
      '.hs-spin{width:12px;height:12px;border-radius:50%;border:1.6px solid currentColor;border-right-color:transparent;animation:hs-spin .7s linear infinite}',
      '@keyframes hs-spin{to{transform:rotate(360deg)}}',
      '.hs-saved{font-size:12px;color:var(--dsw-alias-state-success-primary);white-space:nowrap}',
      '.hs-ok{font-size:12px;color:var(--dsw-alias-state-success-primary)}',
      '.hs-error{font-size:12px;color:var(--dsw-alias-state-error-primary);word-break:break-word}',
      '.hs-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.hs-link{color:var(--dsw-alias-brand-primary);text-decoration:none}',
      '.hs-link:hover{text-decoration:underline}',
      '.hs-dot{opacity:.5}',
      '.hs-path{word-break:break-all}',
      '.ht-root{display:flex;flex-direction:column;height:100%;gap:8px;padding:10px;overflow:hidden}',
      '.ht-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ht-title{font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.ht-device{font-family:ui-monospace,monospace;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.ht-device-select{max-width:150px;padding:2px 4px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:11px}',
      '.ht-toggle{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.ht-meta{font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.ht-list{flex:1;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px}',
      '.ht-list{padding:4px}',
      '.ht-row{display:flex;align-items:center;gap:8px;min-height:26px;padding:1px 8px 1px 2px;border-radius:6px;font-size:12px;cursor:pointer;line-height:1.4}',
      '.ht-row:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.ht-guide{flex:none;font-family:ui-monospace,monospace;font-size:12px;line-height:1.4;white-space:pre;color:var(--dsw-alias-label-secondary);opacity:.55;user-select:none}',
      '.ht-type{flex:none;max-width:11em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,monospace;font-size:11px;padding:1px 6px;border-radius:4px;border:1px solid transparent;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1)}',
      '.ht-type-control{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,transparent)}',
      '.ht-type-text{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}',
      '.ht-type-media{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 35%,transparent)}',
      '.ht-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary)}',
      '.ht-mark{flex:none;font-size:10px;color:var(--dsw-alias-state-success-primary);opacity:.85}',
      '.ht-hint{padding:16px;font-size:13px;color:var(--dsw-alias-label-secondary)}',
      '.ht-error{color:var(--dsw-alias-state-error-primary)}',
      '.ht-probe{margin-top:6px;font-size:11px;color:var(--dsw-alias-label-secondary);word-break:break-all}',
        '.ht-note{font-size:12px;color:var(--dsw-alias-label-secondary);height:18px;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0}',
    ].join('')

    if (typeof document !== 'undefined' && document.getElementById(STYLE_ID) === null) {
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.appendChild(style)
    }


    /**
     * A trigger plus its dropdown panel, closed by an outside press or Escape.
     * @param {object} props open state, toggle/close callbacks, trigger label, children.
     * @returns {object}
     */
    function Dropdown(props) {
      const ref = React.useRef(null)
      const close = props.onClose

      React.useEffect(() => {
        if (!props.open) return undefined
        const onPointerDown = (event) => {
          if (ref.current !== null && !ref.current.contains(event.target)) close()
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') close()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [props.open, close])

      return h('div', { className: 'hl-pop', ref },
        h('button', {
          type: 'button',
          className: `hl-control ${props.className ?? ''}`,
          'aria-expanded': props.open,
          'aria-haspopup': 'true',
          onClick: props.onToggle,
        }, props.label),
        props.open
          ? h('div', { className: `hl-menu ${props.align === 'right' ? 'hl-menu-right' : ''}`, role: 'group' }, props.children)
          : null,
      )
    }

    /**
     * The log panel, laid out after DevEco Studio's HiLog window: a device /
     * process / level / filter bar with in-view search, an action bar, a column
     * header, and the console with level coloring and match highlighting.
     * @param {object} props slot props; `t` is bound to this plugin's namespace.
     * @returns {object} page element.
     */
    /**
     * Read-only project browser: file tree, one file at a time, symbol search.
     * Answers "what does this handler actually do" without opening the IDE —
     * deliberately no editing, no saving, no watching.
     * @param {object} props slot props carrying the translator.
     * @returns {object} page element.
     */
    /* @highlight-start Tokens used by the read-only code panel; kept here so the
     * browser build and the Node self-test tokenize the same way. */
    const ARKTS_KEYWORDS = new Set(('class const let var function return if else for while do switch case '
      + 'break continue new this super import export from as async await try catch finally throw typeof '
      + 'instanceof in of void null undefined true false interface struct enum extends implements public '
      + 'private protected static readonly abstract override namespace type declare module get set default '
      + 'yield delete').split(' '))

    /**
     * Split ArkTS source into per-line tokens for syntax colouring.
     * @param {string} source file text.
     * @returns {Array<Array<{ text: string, cls: string }>>} one array per line.
     */
    function highlightArkTs(source) {
      const lines = []
      let line = []
      let index = 0
      let block = false
      let quote = ''
      const push = (text, cls) => {
        if (text !== '') line.push({ text, cls })
      }
      const isWord = (ch) => typeof ch === 'string' && /[A-Za-z0-9_$]/.test(ch)
      while (index < source.length) {
        const ch = source[index]
        if (ch === '\n') {
          lines.push(line)
          line = []
          index += 1
          continue
        }
        if (block) {
          const end = source.indexOf('*/', index)
          const eol = source.indexOf('\n', index)
          if (end !== -1 && (eol === -1 || end < eol)) {
            push(source.slice(index, end + 2), 'comment')
            block = false
            index = end + 2
            continue
          }
          const stop = eol === -1 ? source.length : eol
          push(source.slice(index, stop), 'comment')
          index = stop
          continue
        }
        if (quote !== '') {
          let cursor = index
          while (cursor < source.length) {
            const mark = source[cursor]
            if (mark === '\\') {
              cursor += 2
              continue
            }
            if (mark === '\n') break
            if (mark === quote) break
            cursor += 1
          }
          if (source[cursor] === quote) {
            push(source.slice(index, cursor + 1), 'string')
            quote = ''
            index = cursor + 1
          } else {
            push(source.slice(index, cursor), 'string')
            index = cursor
          }
          continue
        }
        if (ch === '/' && source[index + 1] === '/') {
          const end = source.indexOf('\n', index)
          const stop = end === -1 ? source.length : end
          push(source.slice(index, stop), 'comment')
          index = stop
          continue
        }
        if (ch === '/' && source[index + 1] === '*') {
          // Leave index on the slash: the block branch below consumes the marker
          // together with the text, so a line holds one comment token, not two.
          block = true
          continue
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          quote = ch
          continue
        }
        if (ch === '@' && isWord(source[index + 1])) {
          let cursor = index + 1
          while (isWord(source[cursor])) cursor += 1
          push(source.slice(index, cursor), 'decorator')
          index = cursor
          continue
        }
        if (/[0-9]/.test(ch)) {
          let cursor = index + 1
          while (cursor < source.length && /[0-9A-Fa-fxX._]/.test(source[cursor])) cursor += 1
          push(source.slice(index, cursor), 'number')
          index = cursor
          continue
        }
        if (isWord(ch)) {
          let cursor = index + 1
          while (isWord(source[cursor])) cursor += 1
          const word = source.slice(index, cursor)
          push(word, ARKTS_KEYWORDS.has(word) ? 'keyword' : (/^[A-Z]/.test(word) ? 'type' : 'plain'))
          index = cursor
          continue
        }
        if ('+-*/%=<>!&|^~?:'.includes(ch)) {
          push(ch, 'op')
          index += 1
          continue
        }
        push(ch, 'plain')
        index += 1
      }
      lines.push(line)
      return lines
    }
    /* @highlight-end */

    // Container / control / text / media only decide the badge colour; a reader
    // scans the left column for shape, the right column for the actual widget.
    const TREE_BOX = /^(Column|Row|Stack|Flex|Grid|GridItem|RelativeContainer|List|ListItem|Scroll|Swiper|Tabs|TabContent|Navigation|NavDestination|Page|SideBarContainer|WaterFlow|Refresh)$/
    const TREE_CONTROL = /(Button|Toggle|Checkbox|Radio|Slider|Search|TextInput|TextArea|Select|Menu|MenuItem|TabBar|Progress)$/
    function treeKind(type) {
      const name = String(type ?? '')
      if (TREE_CONTROL.test(name)) return 'control'
      if (TREE_BOX.test(name)) return 'box'
      if (/Text|Label|Span/.test(name)) return 'text'
      if (/Image|Video|Canvas|Shape/.test(name)) return 'media'
      return 'plain'
    }

    // The Host sends `bounds` as `[l,t][r,b]` (and `boundsRect` as numbers);
    // accept either, because a missing parse used to make every row tap a
    // silent no-op.
    function treeBounds(node) {
      const value = node?.boundsRect ?? node?.bounds
      if (Array.isArray(value)) {
        const numbers = value.map((item) => Number(item))
        if (numbers.length === 4 && numbers.every((item) => Number.isFinite(item))) return numbers
      }
      const match = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(String(value ?? ''))
      return match ? match.slice(1).map(Number) : null
    }

    function TreePage(props) {
      const t = React.useMemo(() => translator(props.t), [props.t])
      const [state, setState] = React.useState('loading')
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState('')
      const [showBounds, setShowBounds] = React.useState(false)
      const [note, setNote] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [device, setDevice] = React.useState('')
      const [deviceInfo, setDeviceInfo] = React.useState({})

      React.useEffect(() => {
        let alive = true
        fetch(`${DEVICES_API}?details=1`, { headers: { accept: 'application/json' } })
          .then((response) => (response.ok ? response.json() : null))
          .then((body) => {
            if (!alive || !Array.isArray(body?.details)) return
            const map = {}
            for (const entry of body.details) if (entry?.id) map[entry.id] = entry
            setDeviceInfo(map)
          })
          .catch(() => {})
        return () => { alive = false }
      }, [])

      const load = React.useCallback(async (target = device) => {
        // Keep the previous tree visible while refreshing; swapping it for a
        // "loading" hint on every tap made the panel flash.
        setState((previous) => (previous === 'ready' ? previous : 'loading'))
        setError('')
        try {
          const params = new URLSearchParams({ bounds: showBounds ? '1' : '0' })
          if (target) params.set('device', target)
          const response = await fetch(`${TREE_API}?${params.toString()}`)
          const text = await response.text()
          let body = null
          try {
            body = text.trim() === '' ? null : JSON.parse(text)
          } catch {
            body = null
          }
          // A 400 here means the Host route is not mounted in the running
          // process (new code needs one Harness restart); say so instead of
          // showing a bare status code.
          if (!response.ok || body === null) {
            const hint = response.status === 400 || response.status === 404 ? '（Host 侧路由还没生效，重启一次 Harness）' : ''
            throw new Error(`HTTP ${response.status}${hint}${text.trim() === '' ? '' : `：${text.trim().slice(0, 120)}`}`)
          }
          if (!body.ok) throw new Error(typeof body.error === 'string' ? body.error : '读取失败')
          setData(body)
          if (body.device) setDevice(body.device)
          setState(body.device ? 'ready' : 'empty')
        } catch (failure) {
          setError(String(failure?.message ?? failure))
          setState('error')
        }
      }, [showBounds, device])

      React.useEffect(() => { load() }, [load])

      // Tapping a row is the point of the tree: read the hierarchy, then act on
      // one node without translating coordinates by hand.
      const tap = React.useCallback(async (node) => {
        const bounds = treeBounds(node)
        if (!data?.device || !bounds) {
          setNote(t('treeNoBounds'))
          return
        }
        const [x1, y1, x2, y2] = bounds
        if (![x1, y1, x2, y2].every((value) => Number.isFinite(value))) return
        setBusy(true)
        setNote('')
        try {
          const response = await fetch(`${TREE_API}/tap`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ device: data.device, x: (x1 + x2) / 2, y: (y1 + y2) / 2 }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body?.ok) throw new Error(body?.error ?? `HTTP ${response.status}`)
          setNote(t('treeTapDone', { type: String(node.type ?? '') }))
          window.setTimeout(load, 800)
        } catch (failure) {
          setNote(String(failure?.message ?? failure))
        } finally {
          setBusy(false)
        }
      }, [data, load, t])

      const rows = Array.isArray(data?.nodes) ? data.nodes : []
      return h('div', { className: 'ht-root' },
        h('div', { className: 'ht-bar' },
          h('span', { className: 'ht-title' }, t('treeTab')),
          (data?.devices?.length ?? 0) > 1
            ? h('select', {
              className: 'ht-device ht-device-select',
              value: device || data?.device || '',
              title: t('treeDevice'),
              onChange: (event) => {
                const next = event.target.value
                setDevice(next)
                load(next)
              },
            }, (data.devices ?? []).map((id) => {
              const info = deviceInfo[id]
              const label = info?.model ? `${info.model} · ${String(id).slice(-4)}` : id
              return h('option', { key: id, value: id, title: id }, label)
            }))
            : data?.device ? h('span', { className: 'ht-device' }, data.device) : null,
          h('label', { className: 'ht-toggle' },
            h('input', { type: 'checkbox', checked: showBounds, onChange: (event) => setShowBounds(Boolean(event.target.checked)) }),
            t('treeBounds'),
          ),
          h('button', { className: 'hs-btn', onClick: load, disabled: state === 'loading' || busy }, t('treeRefresh')),
        ),
        // Fixed-height slot: showing "已点击 X" must not push the tree down.
        h('div', { className: 'ht-note', title: note || '' }, note || (state === 'ready' ? t('treeTapHint') : '')),
        state === 'loading' ? h('div', { className: 'ht-hint' }, t('treeLoading')) : null,
        state === 'empty' ? h('div', { className: 'ht-hint' },
          data?.message ?? t('treeEmpty'),
          // "No devices" from inside the Host can also mean its hdc cannot reach
          // a server; show which binary answered and what it printed.
          data?.probe
            ? h('div', { className: 'ht-probe' },
              `${data.probe.hdc}${data.probe.exitCode === null ? '' : ` · exit ${data.probe.exitCode}`}`,
              data.probe.firstLine ? ` · ${data.probe.firstLine}` : '',
              Array.isArray(data.tried) && data.tried.length > 1 ? `（试了 ${data.tried.length} 个 hdc）` : '',
            )
            : null,
        ) : null,
        state === 'error' ? h('div', { className: 'ht-hint ht-error' }, error) : null,
        state === 'ready' ? h('div', { className: 'ht-meta' },
          t('treeSummary', { n: data.total, d: data.maxDepth }),
          data.truncated ? ` · ${t('treeTruncated', { n: data.shown })}` : '',
        ) : null,
        state === 'ready' ? h('div', { className: 'ht-list' }, rows.map((node, index) => {
          const label = node.text || (node.id ? `#${node.id}` : '')
          return h('div', {
            key: index,
            className: 'ht-row',
            title: node.bounds ? String(node.bounds) : '',
            onClick: () => tap(node),
          },
            h('span', { className: 'ht-guide' }, String(node.guide ?? '')),
            h('span', { className: `ht-type ht-type-${treeKind(node.type)}` }, String(node.type ?? 'Node')),
            h('span', { className: 'ht-label' }, label),
            node.clickable ? h('span', { className: 'ht-mark', title: t('treeTapHint') }, t('treeTappable')) : null,
          )
        })) : null,
      )
    }

    function CodePage(props) {
      const t = React.useMemo(() => translator(props.t), [props.t])
      const [root, setRoot] = React.useState(() => {
        try {
          return localStorage.getItem(CODE_ROOT_KEY) ?? ''
        } catch {
          return ''
        }
      })
      const [status, setStatus] = React.useState('idle')
      const [error, setError] = React.useState('')
      const [entries, setEntries] = React.useState([])
      const [truncated, setTruncated] = React.useState(false)
      const [openPath, setOpenPath] = React.useState('')
      const [jumpLine, setJumpLine] = React.useState(0)
      const [file, setFile] = React.useState(null)
      const [query, setQuery] = React.useState('')
      const [symbols, setSymbols] = React.useState([])
      const [symbolState, setSymbolState] = React.useState('idle')

      const load = React.useCallback(async () => {
        const trimmed = root.trim()
        if (trimmed === '') return
        try {
          localStorage.setItem(CODE_ROOT_KEY, trimmed)
        } catch {
          // private mode: forgetting the path is fine
        }
        setStatus('loading')
        setError('')
        try {
          const response = await fetch(`${CODES_API}?op=tree&root=${encodeURIComponent(trimmed)}`)
          const body = await response.json()
          if (!response.ok || body.ok !== true) {
            setStatus('error')
            setError(body.error ?? `HTTP ${response.status}`)
            return
          }
          setEntries(Array.isArray(body.entries) ? body.entries : [])
          setTruncated(body.truncated === true)
          setStatus('ready')
        } catch (failure) {
          setStatus('error')
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [root])

      const openFile = React.useCallback(async (target) => {
        setOpenPath(target)
        setFile(null)
        try {
          const response = await fetch(`${CODES_API}?op=file&root=${encodeURIComponent(root.trim())}&path=${encodeURIComponent(target)}`)
          const body = await response.json()
          setFile(body.ok === true ? body : { ok: false, error: body.error ?? `HTTP ${response.status}` })
        } catch (failure) {
          setFile({ ok: false, error: failure instanceof Error ? failure.message : String(failure) })
        }
      }, [root])

      // A jump recorded by the log panel: open that file next time this panel is
      // shown. The root is derived from the path hvigor printed, so the reader
      // does not have to paste the project path again.
      React.useEffect(() => {
        let pending = null
        try {
          const raw = localStorage.getItem(CODE_JUMP_KEY)
          if (raw !== null) pending = JSON.parse(raw)
        } catch {
          pending = null
        }
        if (pending === null || typeof pending.path !== 'string') return
        try {
          localStorage.removeItem(CODE_JUMP_KEY)
        } catch {
          // private mode: the entry stays, the jump still happens this once
        }
        const normalized = pending.path.replace(/\\/g, '/')
        const cut = normalized.search(/\/(?:entry|AppScope|features?|common|samples)\//i)
        const nextRoot = cut > 0 ? normalized.slice(0, cut) : root.trim()
        const rel = cut > 0 ? normalized.slice(cut + 1) : normalized
        if (nextRoot !== '') setRoot(nextRoot)
        setJumpLine(Number(pending.line) || 0)
        const target = rel
        setOpenPath(target)
        setFile(null)
        fetch(`${CODES_API}?op=file&root=${encodeURIComponent(nextRoot)}&path=${encodeURIComponent(target)}`)
          .then((response) => response.json())
          .then((body) => setFile(body.ok === true ? body : { ok: false, error: body.error ?? 'HTTP ' + response.status }))
          .catch((failure) => setFile({ ok: false, error: failure instanceof Error ? failure.message : String(failure) }))
      }, [])
      const find = React.useCallback(async () => {
        const needle = query.trim()
        if (needle === '') {
          setSymbols([])
          return
        }
        setSymbolState('loading')
        try {
          const response = await fetch(`${CODES_API}?op=find&root=${encodeURIComponent(root.trim())}&q=${encodeURIComponent(needle)}`)
          const body = await response.json()
          if (body.ok !== true) {
            setSymbolState('error')
            return
          }
          setSymbols(Array.isArray(body.results) ? body.results : [])
          setSymbolState('ready')
        } catch {
          setSymbolState('error')
        }
      }, [query, root])

      const depthOf = (entryPath) => entryPath.split('/').length - 1

      return h('div', { className: 'cd-wrap' },
        h('div', { className: 'cd-bar' },
          h('input', {
            className: 'cd-input',
            value: root,
            placeholder: t('codeRoot'),
            spellCheck: false,
            onChange: (event) => setRoot(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') load()
            },
          }),
          h('button', { className: 'cd-btn', type: 'button', onClick: load }, t('codeLoad')),
          h('input', {
            className: 'cd-input',
            value: query,
            placeholder: t('codeFindHint'),
            spellCheck: false,
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') find()
            },
          }),
          h('button', { className: 'cd-btn', type: 'button', onClick: find }, t('codeFind')),
        ),
        status === 'idle' ? h('div', { className: 'cd-hint' }, t('codeHint')) : null,
        status === 'loading' ? h('div', { className: 'cd-hint' }, '…') : null,
        status === 'error' ? h('div', { className: 'cd-error' }, error) : null,
        symbols.length > 0
          ? h('div', { className: 'cd-sym' }, symbols.map((item) => h('div', {
            key: `${item.file}:${item.line}:${item.name}`,
            className: 'cd-symrow',
            onClick: () => openFile(item.file),
          }, h('span', null, item.kind), h('span', null, item.name), h('span', { className: 'cd-path' }, `${item.file}:${item.line}`))))
          : symbolState === 'ready' ? h('div', { className: 'cd-hint' }, t('codeNoSymbols')) : null,
        status === 'ready'
          ? h('div', { className: 'cd-body' },
            h('div', { className: 'cd-tree' },
              truncated ? h('div', { className: 'cd-hint' }, t('codeTruncated')) : null,
              entries.length === 0
                ? h('div', { className: 'cd-hint' }, t('codeEmpty'))
                : entries.map((entry) => h('button', {
                  key: entry.path,
                  type: 'button',
                  className: 'cd-item',
                  'data-dir': entry.dir ? 'true' : 'false',
                  'data-active': openPath === entry.path ? 'true' : 'false',
                  style: { paddingLeft: `${10 + depthOf(entry.path) * 12}px` },
                  onClick: () => {
                    if (!entry.dir) openFile(entry.path)
                  },
                }, entry.dir ? `${entry.name}/` : entry.name))),
            h('div', { className: 'cd-view' },
              openPath === '' ? h('div', { className: 'cd-hint' }, t('codeHint')) : null,
              openPath === '' ? null : h('div', { className: 'cd-path' }, jumpLine > 0 ? `${openPath}:${jumpLine}` : openPath),
              file === null || openPath === '' ? null : file.ok === true
                ? h('pre', { className: 'cd-code' },
                  renderCodeLines(highlightArkTs(file.text), jumpLine),
                  file.truncated ? h('div', { className: 'cd-line cd-note' }, `… (${t('codeTooLarge')})`) : null)
                : h('div', { className: 'cd-error' }, file.error),
            ),
          )
          : null,
      )
    }

    /**
     * 16px line icon for the right-hand tab bar: a file with a code glyph inside.
     * Stroke width and corner radii match the shell's own icons so the row of tabs
     * reads as one set instead of "our tabs plus theirs".
     * @param {number} size rendered edge length in px.
     * @returns {object}
     */
    function CodeTabIcon(size) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M9.5 1.75H4.5A1.75 1.75 0 0 0 2.75 3.5v9a1.75 1.75 0 0 0 1.75 1.75h6.5A1.75 1.75 0 0 0 12.75 12.5V5z' }),
      h('path', { d: 'M9.25 1.9v3.1h3.4' }),
      h('path', { d: 'M6.4 8.6 5.1 9.9l1.3 1.3M9.8 8.6l1.3 1.3-1.3 1.3' }))
    }

    /**
     * 16px line icon for the hilog tab: a text block with a timeline dot column,
     * deliberately not a terminal prompt so it does not read as "open a shell".
     * @param {number} size rendered edge length in px.
     * @returns {object}
     */
    function LogTabIcon(size) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M3.25 2.5v11' }),
      h('circle', { cx: 3.25, cy: 4.4, r: 1.05, fill: 'currentColor', stroke: 'none' }),
      h('circle', { cx: 3.25, cy: 8.1, r: 1.05, fill: 'currentColor', stroke: 'none' }),
      h('circle', { cx: 3.25, cy: 11.8, r: 1.05, fill: 'currentColor', stroke: 'none' }),
      h('path', { d: 'M6.15 4.4h6.6M6.15 8.1h5.1M6.15 11.8h6.6' }))
    }

    /**
     * Render highlighted source as one block per line, marking the jump target.
     * @param {Array<Array<{ text: string, cls: string }>>} lines tokenised source.
     * @param {number} jumpLine 1-based line to highlight, 0 for none.
     * @returns {Array<object>} React children for a <pre>.
     */
    function renderCodeLines(lines, jumpLine) {
      return lines.map((tokens, lineIndex) => h('div', {
        key: lineIndex,
        className: 1 + lineIndex === jumpLine ? 'cd-line cd-line-hit' : 'cd-line',
      }, tokens.length === 0
        ? '\u200b'
        : tokens.map((token, tokenIndex) => h('span', { key: tokenIndex, className: `cd-tok-${token.cls}` }, token.text))))
    }

    /**
     * Read-only ArkTS viewer handed to dsh-better-sidebar's file-viewer registry.
     * Its built-in editor ships no ArkTS grammar, so .ets files rendered as plain
     * text; this reuses the code panel's tokenizer so both surfaces look alike.
     * @param {object} props viewer contract: content, path, line, onReload.
     * @returns {object}
     */
    function EtsViewer(props) {
      const content = typeof props.content === 'string' ? props.content : ''
      const line = typeof props.line === 'number' ? props.line : 0
      const lines = React.useMemo(() => highlightArkTs(content), [content])
      const host = React.useRef(null)
      React.useEffect(() => {
        const node = host.current
        if (node === null) return
        const hit = node.querySelector('.cd-line-hit')
        if (hit !== null && typeof hit.scrollIntoView === 'function') hit.scrollIntoView({ block: 'center' })
      }, [content, line])
      return h('div', { className: 'hl-ets', ref: host },
        h('pre', { className: 'cd-code' }, lines.length === 0 ? '\u200b' : renderCodeLines(lines, line)))
    }

    function LogsPage(props) {
      const t = React.useMemo(() => translator(props.t), [props.t])
      const tRef = React.useRef(t)
      tRef.current = t

      const [devices, setDevices] = React.useState([])
      const [device, setDevice] = React.useState('')
      const [devicesState, setDevicesState] = React.useState('loading')
      const [processes, setProcesses] = React.useState([])
      const [processesState, setProcessesState] = React.useState('idle')
      const [processPid, setProcessPid] = React.useState(0)
      const [levels, setLevels] = React.useState({ D: false, I: true, W: true, E: true, F: true })
      const [levelOpen, setLevelOpen] = React.useState(false)
      const [filterOpen, setFilterOpen] = React.useState(false)
      const [filters, setFilters] = React.useState({ tag: '', include: '', exclude: '' })
      const [query, setQuery] = React.useState('')
      const [matchCase, setMatchCase] = React.useState(false)
      const [regexMode, setRegexMode] = React.useState(false)
      const [matchIndex, setMatchIndex] = React.useState(0)
      const [searchEpoch, setSearchEpoch] = React.useState(0)
      const [running, setRunning] = React.useState(true)
      const [autoScroll, setAutoScroll] = React.useState(true)
      // Large log text leaves too little room for one-line messages, so wrapping
      // starts on and the action bar can switch it off.
      const [wrap, setWrap] = React.useState(true)
      const [compact, setCompact] = React.useState(false)
      const [fontSize, setFontSize] = React.useState(readFontSize)
      const [status, setStatus] = React.useState('idle')
      const [error, setError] = React.useState('')
      // Clicking a file:line in a log cannot switch panels on its own (the host
      // owns panel selection), so it remembers the spot and says where it went.
      const [jumpHint, setJumpHint] = React.useState('')
      const openSource = React.useCallback((ref) => {
        rememberJump(ref)
        setJumpHint(t('jumpSaved', { path: ref.path, line: ref.line }))
      }, [t])
      const [lines, setLines] = React.useState([])
      const [total, setTotal] = React.useState(0)
      const [attempt, setAttempt] = React.useState(0)
      const [snapshots, setSnapshots] = React.useState(readSnapshots)
      const [compareOpen, setCompareOpen] = React.useState(false)
      const [compareLevel, setCompareLevel] = React.useState('all')
      const [compareKeyword, setCompareKeyword] = React.useState('')
      const [compareBase, setCompareBase] = React.useState('')
      const [compareTarget, setCompareTarget] = React.useState('')
      const [compareResult, setCompareResult] = React.useState(null)
      const [renameId, setRenameId] = React.useState(null)
      const [renameDraft, setRenameDraft] = React.useState('')

      const surfaceRef = React.useRef(null)
      const idRef = React.useRef(0)
      const searchRef = React.useRef({ total: 0, rows: [] })
      const activeMatchRef = React.useRef(0)

      const loadDevices = React.useCallback(async () => {
        setDevicesState('loading')
        try {
          const response = await fetch(DEVICES_API, { headers: { accept: 'application/json' } })
          if (response.status === 404) {
            setDevicesState('unavailable')
            setStatus('unavailable')
            return
          }
          if (!response.ok) {
            setDevicesState('error')
            setError(tRef.current('error.devices'))
            return
          }
          const data = await response.json()
          const found = Array.isArray(data.devices) ? data.devices.filter((id) => typeof id === 'string') : []
          setDevices(found)
          setDevicesState('ready')
          setDevice((current) => (found.includes(current) ? current : (found[0] ?? '')))
        } catch (failure) {
          setDevicesState('error')
          setError(failure && failure.message ? failure.message : tRef.current('error.devices'))
        }
      }, [])

      const loadProcesses = React.useCallback(async (target) => {
        if (typeof target !== 'string' || target === '') return
        setProcessesState('loading')
        try {
          const response = await fetch(`${PROCESSES_API}?device=${encodeURIComponent(target)}`, { headers: { accept: 'application/json' } })
          if (!response.ok) {
            setProcessesState('error')
            setProcesses([])
            if (response.status !== 404) setError(tRef.current('error.processes'))
            return
          }
          const data = await response.json()
          const found = Array.isArray(data.processes)
            ? data.processes.filter((entry) => entry && typeof entry.pid === 'number' && typeof entry.name === 'string')
            : []
          setProcesses(found)
          setProcessesState('ready')
        } catch {
          setProcessesState('error')
          setProcesses([])
        }
      }, [])

      React.useEffect(() => {
        loadDevices()
      }, [loadDevices])

      React.useEffect(() => {
        setProcesses([])
        setProcessPid(0)
        if (device !== '') loadProcesses(device)
      }, [device, loadProcesses])

      // One capture stream per device. Pausing aborts it and keeps the rows;
      // resuming, switching device, or a retry starts a fresh one. A failed or
      // ended capture reconnects after RETRY_MS rather than leaving the panel dead.
      React.useEffect(() => {
        if (device === '' || !running) return undefined
        let disposed = false
        const controller = new AbortController()
        const pending = []
        let retryTimer = null

        const flush = () => {
          if (pending.length === 0) return
          const batch = pending.splice(0, pending.length)
          setLines((previous) => {
            const next = previous.slice()
            for (const frame of batch) {
              if (frame.continuation === true && next.length > 0) {
                const last = next[next.length - 1]
                next[next.length - 1] = { ...last, message: `${last.message}\n${frame.message}` }
                continue
              }
              idRef.current += 1
              next.push(toRow(frame, idRef.current))
            }
            return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next
          })
          setTotal((count) => count + batch.filter((frame) => frame.continuation !== true).length)
        }

        const flushTimer = setInterval(flush, FLUSH_MS)

        const handleFrame = (frame) => {
          if (frame.type === 'line') pending.push(frame)
          else if (frame.type === 'error') setError(String(frame.message ?? 'error'))
        }

        const scheduleRetry = () => {
          if (disposed) return
          retryTimer = setTimeout(() => {
            if (!disposed) setAttempt((value) => value + 1)
          }, RETRY_MS)
        }

        const read = async () => {
          setStatus(attempt === 0 ? 'connecting' : 'reconnecting')
          const url = `${LOGS_API}?device=${encodeURIComponent(device)}&prefill=200`
          try {
            const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/x-ndjson' } })
            if (response.status === 404) {
              setStatus('unavailable')
              return
            }
            if (!response.ok) {
              setStatus('error')
              setError(`HTTP ${response.status}`)
              if (response.status !== 429) scheduleRetry()
              return
            }
            setStatus('live')
            setError('')
            const reader = response.body.getReader()
            const decoder = new TextDecoder()
            let rest = ''
            for (;;) {
              const { value, done } = await reader.read()
              if (done) break
              rest += decoder.decode(value, { stream: true })
              let index = rest.indexOf('\n')
              while (index !== -1) {
                const line = rest.slice(0, index)
                rest = rest.slice(index + 1)
                index = rest.indexOf('\n')
                if (line.trim() === '') continue
                try {
                  handleFrame(JSON.parse(line))
                } catch {}
              }
            }
            if (!disposed) {
              setStatus('reconnecting')
              scheduleRetry()
            }
          } catch (failure) {
            if (disposed || controller.signal.aborted) return
            setStatus('error')
            setError(failure && failure.message ? failure.message : String(failure))
            scheduleRetry()
          }
        }

        read()

        return () => {
          disposed = true
          controller.abort()
          clearInterval(flushTimer)
          if (retryTimer !== null) clearTimeout(retryTimer)
          flush()
        }
      }, [device, running, attempt])

      // Filters run over the retained buffer, exactly as DevEco's console filters
      // do, so changing a level, process, or custom filter never restarts capture.
      const visible = React.useMemo(() => {
        const tagNeedle = filters.tag.trim().toLowerCase()
        const includeNeedle = filters.include.trim().toLowerCase()
        const excludeNeedle = filters.exclude.trim().toLowerCase()
        const kept = lines.filter((row) => {
          if (row.level !== '' && levels[row.level] !== true) return false
          if (processPid !== 0 && row.pid !== processPid) return false
          if (tagNeedle !== '' && !`${row.domain}/${row.tag}`.toLowerCase().includes(tagNeedle)) return false
          if (includeNeedle !== '' || excludeNeedle !== '') {
            const haystack = `${row.tag} ${row.domain} ${row.message}`.toLowerCase()
            if (includeNeedle !== '' && !haystack.includes(includeNeedle)) return false
            if (excludeNeedle !== '' && haystack.includes(excludeNeedle)) return false
          }
          return true
        })
        return kept.length > PANEL_LINES ? kept.slice(kept.length - PANEL_LINES) : kept
      }, [lines, levels, processPid, filters])

      const searchRegex = React.useMemo(() => {
        if (query === '') return null
        const source = regexMode ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        try {
          return new RegExp(source, matchCase ? 'g' : 'gi')
        } catch {
          return null
        }
      }, [query, regexMode, matchCase])

      const search = React.useMemo(() => {
        if (searchRegex === null) return { total: 0, rows: [] }
        let total = 0
        const rows = []
        for (const row of visible) {
          searchRegex.lastIndex = 0
          let count = 0
          let match
          const text = `${row.tag} ${row.message}`
          while ((match = searchRegex.exec(text)) !== null) {
            count += 1
            if (match[0] === '') searchRegex.lastIndex += 1
            if (count >= 200) break
          }
          if (count > 0) {
            rows.push({ id: row.id, start: total, count })
            total += count
          }
          if (total >= 4000) break
        }
        return { total, rows }
      }, [visible, searchRegex])

      const startById = React.useMemo(() => {
        const map = new Map()
        for (const entry of search.rows) map.set(entry.id, entry.start)
        return map
      }, [search])

      searchRef.current = search
      const activeMatch = search.total === 0 ? 0 : Math.min(matchIndex, search.total - 1)
      activeMatchRef.current = activeMatch

      React.useEffect(() => {
        setMatchIndex(0)
        setSearchEpoch((value) => value + 1)
      }, [query, matchCase, regexMode])

      React.useEffect(() => {
        const current = searchRef.current
        if (current.total === 0) return
        const target = current.rows.find((row) => activeMatchRef.current >= row.start && activeMatchRef.current < row.start + row.count)
        if (target === undefined) return
        const node = surfaceRef.current === null ? null : surfaceRef.current.querySelector(`[data-row="${target.id}"]`)
        if (node !== null && typeof node.scrollIntoView === 'function') {
          setAutoScroll(false)
          node.scrollIntoView({ block: 'nearest' })
        }
      }, [activeMatch, searchEpoch])

      React.useEffect(() => {
        const node = surfaceRef.current
        if (node === null || !autoScroll) return
        node.scrollTop = node.scrollHeight
      }, [visible, autoScroll])

      const onScroll = () => {
        const node = surfaceRef.current
        if (node === null) return
        const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 24
        if (atBottom !== autoScroll) setAutoScroll(atBottom)
      }

      const scrollToBottom = () => {
        setAutoScroll(true)
        const node = surfaceRef.current
        if (node !== null) node.scrollTop = node.scrollHeight
      }

      const stepMatch = (delta) => {
        const count = searchRef.current.total
        if (count === 0) return
        setMatchIndex((current) => {
          const base = Math.min(current, count - 1)
          return (base + delta + count) % count
        })
      }

      const save = () => {
        try {
          const blob = new Blob([visible.map(rowText).join('\n')], { type: 'text/plain;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const anchor = document.createElement('a')
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
          anchor.href = url
          anchor.download = `hilog-${stamp}.log`
          document.body.appendChild(anchor)
          anchor.click()
          anchor.remove()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
        } catch {
          setError(t('error.save'))
        }
      }

      const toggleRun = () => {
        if (running) setStatus('paused')
        else {
          setAttempt(0)
          setStatus('connecting')
        }
        setRunning(!running)
      }

      /**
       * Freeze the filtered view into a named snapshot.
       *
       * The filter is applied first on purpose: "compare what I care about"
       * beats re-deriving a filter in the diff view.
       */
      const takeSnapshot = () => {
        const rows = visible.map(rowText)
        if (rows.length === 0) return
        const now = new Date()
        const entry = {
          id: `${now.getTime()}`,
          at: now.toLocaleTimeString(undefined, { hour12: false }),
          name: '',
          device: device === '' ? t('devicesNone') : device,
          lines: rows.slice(-SNAPSHOT_LINES_MAX),
        }
        setSnapshots((current) => {
          const next = trimSnapshots([entry, ...current].slice(0, SNAPSHOTS_MAX))
          storeSnapshots(next)
          return next
        })
        setCompareResult(null)
      }

      /**
       * A snapshot is only useful if it can be named: "after login" means
       * something to the next person, "10:31:02" does not.
       */
      const snapshotTitle = (entry) => (entry.name ? entry.name : entry.at)

      const renameSnapshot = (id, name) => {
        setSnapshots((current) => {
          const next = current.map((entry) => (entry.id === id ? { ...entry, name } : entry))
          storeSnapshots(next)
          return next
        })
        setRenameId(null)
      }

      const deleteSnapshot = (id) => {
        setSnapshots((current) => {
          const next = current.filter((entry) => entry.id !== id)
          storeSnapshots(next)
          return next
        })
        setCompareResult(null)
        if (compareBase === id) setCompareBase('')
        if (compareTarget === id) setCompareTarget('')
      }

      const exportSnapshot = (entry) => {
        try {
          const blob = new Blob([`${entry.lines.join('\n')}\n`], { type: 'text/plain;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const link = document.createElement('a')
          link.href = url
          link.download = `harmony-${(entry.name || entry.at).replace(/[^\w.-]+/g, '-')}-${entry.device}.log`
          document.body.appendChild(link)
          link.click()
          link.remove()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
        } catch {
          // A blocked download is not worth an exception inside the panel.
        }
      }

      const openCompare = () => {
        setCompareOpen((open) => {
          if (open) return false
          const list = snapshots
          if (list.length === 0) return true
          setCompareTarget(list[0].id)
          setCompareBase((list[1] ?? list[0]).id)
          return true
        })
      }

      const runCompare = () => {
        const base = snapshots.find((entry) => entry.id === compareBase)
        const target = snapshots.find((entry) => entry.id === compareTarget)
        if (base === undefined || target === undefined) {
          setCompareResult(null)
          return
        }
        const baseLines = filterSnapshotLines(base.lines, compareLevel, compareKeyword)
        const targetLines = filterSnapshotLines(target.lines, compareLevel, compareKeyword)
        setCompareResult({
          ...diffSnapshots({ lines: baseLines }, { lines: targetLines }),
          baseCount: baseLines.length,
          targetCount: targetLines.length,
          filtered: compareLevel !== 'all' || compareKeyword.trim() !== '',
        })
      }

      const toggleLevel = (level) => setLevels((current) => ({ ...current, [level]: current[level] !== true }))
      const allLevelsOn = LEVELS.every((level) => levels[level] === true)
      const toggleAllLevels = () => {
        const next = {}
        for (const level of LEVELS) next[level] = !allLevelsOn
        setLevels(next)
      }

      const activeFilterCount = ['tag', 'include', 'exclude'].filter((key) => filters[key].trim() !== '').length
      const selectedLevels = LEVELS.filter((level) => levels[level])
      const levelLabel = allLevelsOn ? t('allLevels') : (selectedLevels.length === 0 ? '—' : selectedLevels.join(' '))

      const statusKey = {
        idle: 'status.idle',
        connecting: 'status.connecting',
        live: 'status.live',
        paused: 'status.paused',
        reconnecting: 'status.reconnecting',
        error: 'status.error',
        unavailable: 'status.unavailable',
      }[status] ?? 'status.idle'

      const emptyKey = devicesState === 'unavailable'
        ? 'empty.unavailable'
        : (devices.length === 0 ? 'empty.noDevice' : (lines.length > 0 ? 'empty.filtered' : 'empty.none'))
      const emptyHintKey = `${emptyKey}Hint`
      const columns = compact
        ? ['col.time', 'col.level', 'col.tag', 'col.message']
        : ['col.time', 'col.pid', 'col.tid', 'col.level', 'col.tag', 'col.message']

      // Monospace advance is ~0.6em, so the fixed columns scale with the chosen
      // log font while the message keeps the remaining width.
      const advance = fontSize * 0.6
      const span = (count) => `${Math.round(advance * count)}px`
      const gridColumns = compact
        ? `${span(19)} ${span(2)} minmax(${span(12)},${span(24)}) minmax(0,1fr)`
        : `${span(19)} ${span(5)} ${span(5)} ${span(2)} minmax(${span(12)},${span(24)}) minmax(0,1fr)`

      const searchCount = searchRegex === null && query !== ''
        ? h('span', { className: 'hl-count hl-count-invalid' }, t('invalidRegex'))
        : (query === ''
          ? null
          : h('span', { className: 'hl-count' }, search.total === 0 ? t('noMatch') : `${activeMatch + 1}/${search.total}`))

      return h('div', {
        className: 'hl-page',
        'data-compact': compact ? 'true' : 'false',
        'data-wrap': wrap ? 'true' : 'false',
        style: { '--hl-font': `${fontSize}px`, '--hl-cols': gridColumns },
      },
      h('header', { className: 'hl-head' },
        h('div', { className: 'hl-heading' },
          h('h1', { className: 'hl-title' }, t('title')),
          h('p', { className: 'hl-intro' },
            h('span', { className: `hl-dot hl-dot-${status}`, 'aria-hidden': 'true' }),
            h('span', null, t(statusKey)),
            device === '' ? null : h('span', null, `· ${device}`),
            h('span', null, `· ${t('foot.total', { n: total })}`),
            h('span', null, `· ${t('foot.shown', { n: visible.length })}`),
          ),
        ),
      ),
      h('div', { className: 'hl-filterbar' },
        h('select', {
          className: 'hl-control hl-select',
          value: device,
          'aria-label': t('device'),
          onChange: (event) => {
            setAttempt(0)
            setLines([])
            setTotal(0)
            setError('')
            setStatus(running ? 'connecting' : 'paused')
            setDevice(event.target.value)
          },
        },
        devices.length === 0
          ? h('option', { value: '' }, t('devicesNone'))
          : devices.map((id) => h('option', { key: id, value: id }, id)),
        ),
        h('button', {
          className: 'hl-control hl-icon-btn',
          type: 'button',
          onClick: loadDevices,
          title: t('refreshDevices'),
          'aria-label': t('refreshDevices'),
        }, '⟳'),
        h('select', {
          className: 'hl-control hl-select hl-process-select',
          value: String(processPid),
          'aria-label': t('process'),
          onChange: (event) => setProcessPid(Number.parseInt(event.target.value, 10) || 0),
        },
        h('option', { value: '0' }, t('allProcesses')),
        processes.map((entry) => h('option', { key: `${entry.pid}:${entry.name}`, value: String(entry.pid) }, `${entry.name} (${entry.pid})`)),
        ),
        h('button', {
          className: 'hl-control hl-icon-btn',
          type: 'button',
          onClick: () => loadProcesses(device),
          disabled: device === '' || processesState === 'loading',
          title: t('refreshProcesses'),
          'aria-label': t('refreshProcesses'),
        }, '⟳'),

        h(Dropdown, {
          className: 'hl-select',
          label: `${t('level')} · ${levelLabel}`,
          open: levelOpen,
          onToggle: () => setLevelOpen((value) => !value),
          onClose: () => setLevelOpen(false),
        },
        h('div', { className: 'hl-menu-title' }, t('level')),
        h('label', { className: 'hl-check' },
          h('input', { type: 'checkbox', checked: allLevelsOn, onChange: toggleAllLevels }),
          h('span', null, t('allLevels')),
        ),
        LEVELS.map((level) => h('label', { key: level, className: 'hl-check' },
          h('input', { type: 'checkbox', checked: levels[level] === true, onChange: () => toggleLevel(level) }),
          h('span', { className: 'hl-lv', 'data-level': level }, level),
          h('span', null, LEVEL_LABELS[level]),
        )),
        ),

        h(Dropdown, {
          className: 'hl-select',
          label: activeFilterCount === 0 ? t('filter') : `${t('filter')} · ${activeFilterCount}`,
          open: filterOpen,
          onToggle: () => setFilterOpen((value) => !value),
          onClose: () => setFilterOpen(false),
        },
        h(FilterFields, {
          t,
          initial: filters,
          onApply: (next) => {
            setFilters(next)
            setFilterOpen(false)
          },
          onClear: () => {
            setFilters({ tag: '', include: '', exclude: '' })
            setFilterOpen(false)
          },
        }),
        ),

        h('div', { className: 'hl-search-wrap' },
          h('input', {
            className: 'hl-control hl-search',
            type: 'search',
            value: query,
            placeholder: t('searchPlaceholder'),
            'aria-label': t('search'),
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                stepMatch(event.shiftKey ? -1 : 1)
              }
            },
          }),
          h('button', {
            type: 'button',
            className: 'hl-control hl-icon-btn',
            'aria-pressed': matchCase,
            title: t('matchCase'),
            'aria-label': t('matchCase'),
            onClick: () => setMatchCase((value) => !value),
          }, 'Aa'),
          h('button', {
            type: 'button',
            className: 'hl-control hl-icon-btn',
            'aria-pressed': regexMode,
            title: t('regex'),
            'aria-label': t('regex'),
            onClick: () => setRegexMode((value) => !value),
          }, '.*'),
          h('button', {
            type: 'button',
            className: 'hl-control hl-icon-btn',
            title: t('prevMatch'),
            'aria-label': t('prevMatch'),
            disabled: search.total === 0,
            onClick: () => stepMatch(-1),
          }, '↑'),
          h('button', {
            type: 'button',
            className: 'hl-control hl-icon-btn',
            title: t('nextMatch'),
            'aria-label': t('nextMatch'),
            disabled: search.total === 0,
            onClick: () => stepMatch(1),
          }, '↓'),
          searchCount,
        ),
      ),
      h('div', { className: 'hl-actionbar' },
        h('button', { className: 'hl-control', type: 'button', onClick: toggleRun }, running ? t('pause') : t('resume')),
        h('button', {
          className: 'hl-control',
          type: 'button',
          'aria-pressed': autoScroll,
          onClick: scrollToBottom,
        }, t('scrollEnd')),
        h('button', {
          className: 'hl-control',
          type: 'button',
          'aria-pressed': wrap,
          onClick: () => setWrap((value) => !value),
        }, t('softWrap')),
        h('button', {
          className: 'hl-control',
          type: 'button',
          'aria-pressed': compact,
          onClick: () => setCompact((value) => !value),
        }, compact ? t('compact') : t('standard')),
        h('button', {
          className: 'hl-control',
          type: 'button',
          disabled: visible.length === 0,
          onClick: save,
        }, t('save')),
        h('button', {
          className: 'hl-control',
          type: 'button',
          disabled: visible.length === 0,
          onClick: takeSnapshot,
        }, t('snapshot')),
        h('button', {
          className: 'hl-control',
          type: 'button',
          'aria-pressed': compareOpen,
          onClick: openCompare,
        }, t('compare')),
        h('button', {
          className: 'hl-control',
          type: 'button',
          onClick: () => {
            setLines([])
            setTotal(0)
            setError('')
          },
        }, t('clear')),
        h('label', { className: 'hl-font' },
          h('span', null, t('fontSize')),
          h('select', {
            className: 'hl-control hl-font-select',
            value: String(fontSize),
            'aria-label': t('fontSize'),
            onChange: (event) => {
              const next = Number.parseInt(event.target.value, 10)
              if (!FONT_SIZES.includes(next)) return
              setFontSize(next)
              storeFontSize(next)
            },
          }, FONT_SIZES.map((size) => h('option', { key: size, value: String(size) }, `${size}px`))),
        ),
      ),
      compareOpen ? h('section', { className: 'hl-compare' },
        h('div', { className: 'hl-compare-head' },
          h('h2', { className: 'hl-compare-title' }, t('compareTitle')),
          h('button', { className: 'hl-control', type: 'button', onClick: openCompare }, t('compareClose')),
        ),
        snapshots.length === 0
          ? h('p', { className: 'hl-compare-hint' }, t('snapshotsNone'))
          : h('div', { className: 'hl-compare-row' },
            h('label', { className: 'hl-font' },
              h('span', null, t('compareBase')),
              h('select', {
                className: 'hl-control hl-select',
                'aria-label': t('compareBase'),
                value: compareBase,
                onChange: (event) => setCompareBase(event.target.value),
              }, snapshots.map((entry) => h('option', { key: entry.id, value: entry.id }, `${snapshotTitle(entry)} · ${entry.device} · ${entry.lines.length}`)))),
            h('label', { className: 'hl-font' },
              h('span', null, t('compareTarget')),
              h('select', {
                className: 'hl-control hl-select',
                'aria-label': t('compareTarget'),
                value: compareTarget,
                onChange: (event) => setCompareTarget(event.target.value),
              }, snapshots.map((entry) => h('option', { key: entry.id, value: entry.id }, `${snapshotTitle(entry)} · ${entry.device} · ${entry.lines.length}`)))),
            h('label', { className: 'hl-font' },
              h('span', null, t('compareLevel')),
              h('select', {
                className: 'hl-control hl-select',
                'aria-label': t('compareLevel'),
                value: compareLevel,
                onChange: (event) => setCompareLevel(event.target.value),
              }, [
                { value: 'all', label: t('levelAll') },
                { value: 'error', label: t('levelError') },
                { value: 'errorWarn', label: t('levelErrorWarn') },
              ].map((option) => h('option', { key: option.value, value: option.value }, option.label)))),
            h('label', { className: 'hl-font' },
              h('span', null, t('compareKeyword')),
              h('input', {
                className: 'hl-control',
                type: 'search',
                value: compareKeyword,
                placeholder: t('compareKeywordPlaceholder'),
                onInput: (event) => setCompareKeyword(event.target.value),
              })),
            h('button', { className: 'hl-control', type: 'button', onClick: runCompare }, t('compareRun')),
          ),
        snapshots.length === 0 ? null : h('div', { className: 'hl-snap-list' },
          h('p', { className: 'hl-compare-hint' }, t('snapshotListHint')),
          ...snapshots.map((entry) => h('div', { key: entry.id, className: 'hl-snap-row' },
            renameId === entry.id
              ? h('input', {
                className: 'hl-control hl-snap-input',
                autoFocus: true,
                value: renameDraft,
                placeholder: t('snapshotNamePlaceholder'),
                onInput: (event) => setRenameDraft(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') renameSnapshot(entry.id, renameDraft.trim())
                  if (event.key === 'Escape') setRenameId(null)
                },
              })
              : h('span', { className: 'hl-snap-name', title: entry.at }, snapshotTitle(entry)),
            h('span', { className: 'hl-snap-meta' }, `${entry.at} · ${entry.device} · ${entry.lines.length}`),
            h('span', { className: 'hl-snap-actions' },
              renameId === entry.id
                ? h('button', { className: 'hl-control', type: 'button', onClick: () => renameSnapshot(entry.id, renameDraft.trim()) }, t('snapshotRenameSave'))
                : h('button', { className: 'hl-control', type: 'button', onClick: () => { setRenameId(entry.id); setRenameDraft(entry.name || '') } }, t('snapshotRename')),
              h('button', { className: 'hl-control', type: 'button', onClick: () => exportSnapshot(entry) }, t('snapshotExport')),
              h('button', { className: 'hl-control', type: 'button', onClick: () => deleteSnapshot(entry.id) }, t('snapshotDelete')),
            ),
          )),
        ),
        compareResult === null ? null : h('div', { className: 'hl-diff' },
          compareResult.filtered
            ? h('div', { className: 'hl-compare-hint' }, t('diffFiltered', { base: compareResult.baseCount, target: compareResult.targetCount }))
            : null,
          h('div', null, compareResult.added.length === 0 && compareResult.removed.length === 0
            ? t('diffIdentical')
            : t('diffSummary', {
              added: compareResult.added.length,
              removed: compareResult.removed.length,
              same: compareResult.same,
            })),
          ...compareResult.added.slice(0, 120).map((line, index) => h('div', { key: `add-${index}`, className: 'hl-diff-add' }, `+ ${line}`)),
          ...compareResult.removed.slice(0, 120).map((line, index) => h('div', { key: `del-${index}`, className: 'hl-diff-del' }, `- ${line}`)),
          compareResult.added.length + compareResult.removed.length > 240
            ? h('div', { className: 'hl-compare-hint' }, t('diffTruncated', { n: 240 }))
            : null,
        ),
      ) : null,
      h('div', { className: 'hl-headrow' }, columns.map((key) => h('span', { key }, t(key)))),
      h('div', {
        className: 'hl-surface',
        ref: surfaceRef,
        role: 'log',
        onScroll,
      },
      visible.length === 0
        ? h('div', { className: 'hl-empty' },
          h('p', { className: 'hl-empty-title' }, t(emptyKey)),
          h('p', null, t(emptyHintKey)),
        )
        : visible.map((row) => h(Row, {
          key: row.id,
          row,
          compact,
          regex: searchRegex,
          active: activeMatch,
          base: startById.get(row.id) ?? 0,
          onOpenSource: openSource,
        })),
      ),
      jumpHint === '' ? null : h('div', { className: 'hl-jump' }, jumpHint),
      h('footer', { className: 'hl-foot' },
        h('span', { className: error === '' ? undefined : 'hl-foot-error' }, error === '' ? t('foot.retained', { n: lines.length }) : error),
        autoScroll
          ? null
          : h('button', { className: 'hl-control', type: 'button', onClick: scrollToBottom }, t('scrollEnd')),
      ),
      )
    }

    /**
     * One console row. The message is split by the search expression so matches
     * are highlighted; `active` marks the selected occurrence and `base` is this
     * row's first global match index.
     * @param {object} props row, view mode, search regex, active index, base index.
     * @returns {object}
     */
    // A log line that names a source position ("Index.ets:42:9", and the
    // absolute paths hvigor prints) is the one place a reader wants to jump.
    const SOURCE_REF_RE = /((?:[A-Za-z]:)?[A-Za-z0-9_@./\\-]*[\w-]+\.(?:ets|ts|tsx|js|json5?)):(\d{1,5})(?::(\d{1,3}))?/g
    const CODE_JUMP_KEY = 'harmony.code.jump'

    /**
     * Source positions mentioned by one log message.
     * @param {string} text message body.
     * @returns {{path: string, line: number, column: number|null, index: number}[]}
     */
    function sourceRefsIn(text) {
      const found = []
      SOURCE_REF_RE.lastIndex = 0
      let match
      while ((match = SOURCE_REF_RE.exec(String(text ?? ''))) !== null) {
        found.push({ path: match[1], line: Number(match[2]), column: match[3] ? Number(match[3]) : null, index: match.index })
        if (found.length > 8) break
      }
      return found
    }

    /**
     * Remember a position so the code panel opens there next time it is shown.
     * @param {{path: string, line: number}} ref position.
     * @returns {void}
     */
    function rememberJump(ref) {
      try {
        localStorage.setItem(CODE_JUMP_KEY, JSON.stringify({ path: ref.path, line: ref.line, at: Date.now() }))
      } catch {
        // private mode: the jump is a convenience, not state we must keep
      }
    }

    function Row(props) {
      const { row, compact, regex, active, base } = props
      let occurrence = base
      const parts = []
      let last = 0

      if (regex !== null) {
        const text = row.message
        regex.lastIndex = 0
        let match
        while ((match = regex.exec(text)) !== null) {
          if (match[0] === '') {
            regex.lastIndex += 1
            continue
          }
          if (match.index > last) parts.push(text.slice(last, match.index))
          const current = occurrence
          occurrence += 1
          parts.push(h('mark', {
            key: `m${current}`,
            className: current === active ? 'hl-mark hl-mark-active' : 'hl-mark',
          }, match[0]))
          last = match.index + match[0].length
          if (parts.length > 300) break
        }
      }
      if (last < row.message.length) parts.push(row.message.slice(last))

      // Without an active search the message is still worth splitting: hvigor
      // and crash logs name a file and a line, and that is the one thing a
      // reader wants to click.
      let messageParts = parts
      if (regex === null && typeof props.onOpenSource === 'function') {
        const refs = sourceRefsIn(row.message)
        if (refs.length > 0) {
          messageParts = []
          let cursor = 0
          refs.forEach((ref, index) => {
            if (ref.index > cursor) messageParts.push(row.message.slice(cursor, ref.index))
            messageParts.push(h('button', {
              key: `src${index}`,
              className: 'hl-src',
              type: 'button',
              title: `${ref.path}:${ref.line}`,
              onClick: () => props.onOpenSource(ref),
            }, ref.text))
            cursor = ref.index + ref.text.length
          })
          if (cursor < row.message.length) messageParts.push(row.message.slice(cursor))
        }
      }

      const level = row.level === '' ? 'C' : row.level
      const tagText = row.tag === '' ? '' : `${row.domain}/${row.tag}`

      return h('div', {
        className: 'hl-row',
        'data-level': level,
        'data-row': row.id,
      },
      h('span', { className: 'hl-cell hl-time', title: row.time }, row.time),
      compact ? null : h('span', { className: 'hl-cell hl-pid' }, String(row.pid)),
      compact ? null : h('span', { className: 'hl-cell hl-tid' }, String(row.tid)),
      h('span', { className: 'hl-cell hl-lv' }, row.level),
      h('span', { className: 'hl-cell hl-cell-tag', title: tagText }, tagText),
      h('span', { className: 'hl-cell hl-cell-msg' }, parts),
      )
    }

    /**
     * The custom-filter fields. DevEco's filter dialog exposes tag, message,
     * package and PID; the pid and level seats already live in the bar above.
     * @param {object} props translator, initial values, apply/clear callbacks.
     * @returns {object}
     */
    function FilterFields(props) {
      const { t } = props
      const [tag, setTag] = React.useState(props.initial.tag)
      const [include, setInclude] = React.useState(props.initial.include)
      const [exclude, setExclude] = React.useState(props.initial.exclude)

      return h('div', null,
        h('div', { className: 'hl-menu-title' }, t('filter')),
        h('div', { className: 'hl-field' },
          h('label', { htmlFor: 'hl-filter-tag' }, t('filterTag')),
          h('input', {
            id: 'hl-filter-tag',
            value: tag,
            placeholder: t('filterTagHint'),
            onChange: (event) => setTag(event.target.value),
          }),
        ),
        h('div', { className: 'hl-field' },
          h('label', { htmlFor: 'hl-filter-include' }, t('filterInclude')),
          h('input', {
            id: 'hl-filter-include',
            value: include,
            placeholder: t('filterIncludeHint'),
            onChange: (event) => setInclude(event.target.value),
          }),
        ),
        h('div', { className: 'hl-field' },
          h('label', { htmlFor: 'hl-filter-exclude' }, t('filterExclude')),
          h('input', {
            id: 'hl-filter-exclude',
            value: exclude,
            placeholder: t('filterExcludeHint'),
            onChange: (event) => setExclude(event.target.value),
          }),
        ),
        h('div', { className: 'hl-menu-actions' },
          h('button', { className: 'hl-control', type: 'button', onClick: props.onClear }, t('filterClear')),
          h('button', { className: 'hl-control', type: 'button', onClick: () => props.onApply({ tag, include, exclude }) }, t('filterApply')),
        ),
      )
    }

    /**
     * Sidebar icon: a console box with a chevron and two result lines.
     * @param {{ size?: number, active?: boolean }} props icon presentation.
     * @returns {object} svg element.
     */
    /**
     * The settings card.
     *
     * Everything shown here is a *default* for later calls; each row says so in
     * one sentence, because a save button that silently changes what the next
     * build does is the kind of surprise this page exists to avoid. There is no
     * password field: signing credentials live in the project, not in DSH.
     */
    function SettingsSection(props) {
      const t = translator(props.t)
      const [state, setState] = React.useState({ loading: true, values: null, version: '', repository: '', settingsPath: '' })
      const [draft, setDraft] = React.useState({})
      const [status, setStatus] = React.useState(null)
      const [saving, setSaving] = React.useState(false)

      React.useEffect(() => {
        let alive = true
        fetch(SETTINGS_API, { headers: { accept: 'application/json' } })
          .then(async (response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            return response.json()
          })
          .then((body) => {
            if (!alive) return
            if (body?.ok !== true) throw new Error(body?.error ?? t('settingsLoadFailed'))
            setState({
              loading: false,
              values: body.values,
              version: body.version,
              repository: body.repository,
              settingsPath: body.settingsPath,
            })
            setDraft({})
          })
          .catch((error) => {
            if (alive) setState((prev) => ({ ...prev, loading: false, error: error.message }))
          })
        return () => { alive = false }
      }, [])

      const values = { ...(state.values ?? {}), ...draft }
      const edited = Object.keys(draft).length > 0
      const set = (key, value) => {
        setStatus(null)
        setDraft((prev) => ({ ...prev, [key]: value }))
      }

      const save = () => {
        if (Object.keys(draft).length === 0) return
        setSaving(true)
        setStatus(null)
        fetch(SETTINGS_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(draft),
        })
          .then(async (response) => {
            const body = await response.json().catch(() => ({}))
            if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
            setState((prev) => ({ ...prev, values: body.values, settingsPath: body.settingsPath }))
            setDraft({})
            setStatus({ ok: true, text: t('settingsSaved') })
          })
          .catch((error) => setStatus({ ok: false, text: `${t('settingsSaveFailed')}：${error.message}` }))
          .finally(() => setSaving(false))
      }

      /**
       * Ask the host to fill whichever environment-shaped rows the file never
       * answered. The host owns the probing (project / SDK / hvigor), so the page
       * only shows the result and never guesses on its own.
       */
      const suggest = () => {
        setSaving(true)
        setStatus(null)
        fetch(SETTINGS_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ defaults: true }),
        })
          .then(async (response) => {
            const body = await response.json().catch(() => ({}))
            if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
            const applied = Array.isArray(body.applied) ? body.applied : []
            setState((prev) => ({ ...prev, values: body.values }))
            setDraft({})
            setStatus({
              ok: true,
              text: applied.length > 0 ? `${t('settingsSuggested')}（${applied.join('、')}）` : t('settingsSuggestNone'),
            })
          })
          .catch((error) => setStatus({ ok: false, text: `${t('settingsSaveFailed')}：${error.message}` }))
          .finally(() => setSaving(false))
      }

      if (state.loading) return h('div', { className: 'hs-page' }, h('div', { className: 'hs-hint' }, t('settingsLoading')))
      if (state.error) return h('div', { className: 'hs-page' }, h('div', { className: 'hs-error' }, state.error))

      const textRow = (key, labelKey, hintKey, placeholder) => h('div', { className: 'hs-row' },
        h('div', { className: 'hs-label' },
          h('div', { className: 'hs-name' }, t(labelKey)),
          h('div', { className: 'hs-hint' }, t(hintKey))),
        h('input', {
          className: 'hs-input',
          value: values[key] ?? '',
          placeholder,
          spellCheck: false,
          onChange: (event) => set(key, event.target.value),
        }))

      const numberRow = (key, labelKey, hintKey) => h('div', { className: 'hs-row' },
        h('div', { className: 'hs-label' },
          h('div', { className: 'hs-name' }, t(labelKey)),
          h('div', { className: 'hs-hint' }, t(hintKey))),
        h('input', {
          className: 'hs-input hs-input-narrow',
          type: 'number',
          value: values[key] ?? '',
          onChange: (event) => set(key, event.target.value === '' ? '' : Number(event.target.value)),
        }))

      const selectRow = (key, labelKey, hintKey, options) => h('div', { className: 'hs-row' },
        h('div', { className: 'hs-label' },
          h('div', { className: 'hs-name' }, t(labelKey)),
          h('div', { className: 'hs-hint' }, t(hintKey))),
        h('select', {
          className: 'hs-input hs-input-narrow',
          value: values[key] ?? '',
          onChange: (event) => set(key, event.target.value),
        }, options.map((option) => h('option', { key: option, value: option }, t(`settingsOption_${key}_${option}`)))))

      /** Boolean preference: a checkbox, because a two-item dropdown reads worse. */
      const checkRow = (key, labelKey, hintKey) => h('div', { className: 'hs-row' },
        h('div', { className: 'hs-label' },
          h('div', { className: 'hs-name' }, t(labelKey)),
          h('div', { className: 'hs-hint' }, t(hintKey))),
        h('label', { className: 'hs-check' },
          h('input', {
            type: 'checkbox',
            checked: values[key] !== false,
            onChange: (event) => set(key, event.target.checked),
          })))

      const group = (titleKey, rows) => h('div', { className: 'hs-group' },
        h('div', { className: 'hs-group-title' }, t(titleKey)),
        rows)

      const link = (href, text) => h('a', { className: 'hs-link', href, target: '_blank', rel: 'noopener noreferrer' }, text)
      const repo = state.repository || 'https://github.com/mobius-2046/dsh-harmonyos-agent'

      return h('div', { className: 'hs-page' },
        h('div', { className: 'hs-head' },
          h('div', null,
            h('div', { className: 'hs-title' }, t('settingsTitle')),
            h('div', { className: 'hs-hint' }, t('settingsIntro'))),
          h('div', { className: 'hs-actions' },
            status?.ok === true ? h('span', { className: 'hs-saved' }, t('settingsSaved')) : null,
            h('button', {
              className: 'hs-text-button',
              type: 'button',
              title: t('settingsSuggestHint'),
              disabled: saving,
              onClick: suggest,
            }, t('settingsSuggest')),
            h('button', {
              className: 'hs-save-icon',
              type: 'button',
              title: t('settingsSave'),
              'aria-label': t('settingsSave'),
              disabled: !edited || saving,
              onClick: save,
            }, saving
              ? h('span', { className: 'hs-spin' })
              : h('svg', {
                width: 14,
                height: 14,
                viewBox: '0 0 14 14',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.9,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
              }, h('path', { d: 'M2.2 7.6 5.4 10.6 11.8 3.6' }))))),

        status && status.ok !== true ? h('div', { className: 'hs-error' }, status.text) : null,

        group('settingsGroupProject', [
          textRow('projectDir', 'settingsProjectDir', 'settingsProjectDirHint', 'D:\\workspace\\myapp'),
          textRow('apiSdkRoot', 'settingsApiSdkRoot', 'settingsApiSdkRootHint', 'D:\\SDK\\OpenHarmony\\20\\ets\\api'),
        ]),
        group('settingsGroupBuild', [
          selectRow('hdcSource', 'settingsHdcSource', 'settingsHdcSourceHint', ['auto', 'server', 'sdk', 'newest']),
          selectRow('hvigorCache', 'settingsHvigorCache', 'settingsHvigorCacheHint', ['auto', 'shared', 'isolated']),
          numberRow('buildTimeoutMin', 'settingsBuildTimeout', 'settingsBuildTimeoutHint'),
        ]),
        group('settingsGroupLogs', [
          numberRow('logsSeconds', 'settingsLogsSeconds', 'settingsLogsSecondsHint'),
          selectRow('logsView', 'settingsLogsView', 'settingsLogsViewHint', ['summary', 'raw']),
          numberRow('devicePollSeconds', 'settingsDevicePoll', 'settingsDevicePollHint'),
          checkRow('logsAppOnly', 'settingsLogsAppOnly', 'settingsLogsAppOnlyHint'),
          numberRow('panelLines', 'settingsPanelLines', 'settingsPanelLinesHint'),
        ]),

        h('div', { className: 'hs-foot' },
          h('span', null, state.version ? `v${state.version}` : ''),
          h('span', { className: 'hs-dot' }, '·'),
          link(`${repo}/releases`, t('settingsChangelog')),
          h('span', { className: 'hs-dot' }, '·'),
          link(repo, 'GitHub'),
          h('span', { className: 'hs-dot' }, '·'),
          link(`${repo}/issues/new`, t('settingsIssues'))),
        h('div', { className: 'hs-hint hs-path' }, `${t('settingsFile')}：${state.settingsPath}`))
    }

    function PanelIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('rect', {
        x: 2.25,
        y: 2.75,
        width: 11.5,
        height: 10.5,
        rx: 2.25,
        stroke: 'currentColor',
        strokeWidth: 1.25,
      }),
      h('path', {
        d: 'M4.9 6.1 6.4 7.6 4.9 9.1',
        stroke: 'currentColor',
        strokeWidth: 1.25,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M8.2 7.6h3.2M8.2 9.8h2.2',
        stroke: 'currentColor',
        strokeWidth: 1.25,
        strokeLinecap: 'round',
      }),
      )
    }


    /**
     * Poll the Host device list. Slower while the popover is closed so the
     * badge stays honest without a request every few seconds.
     * @param {boolean} open whether the popover is showing.
     * @returns {[{ ok: boolean, devices: string[], error: string | null }, () => Promise<void>]}
     */
    function useDeviceList(open) {
      const [state, setState] = React.useState({ ok: true, devices: [], details: {}, preferred: null, error: null })
      // Details (model/battery/memory) cost a shell probe per device, so they
      // are only fetched while the popover is open, and at most every 15 s.
      const openRef = React.useRef(open)
      const detailsAt = React.useRef(0)
      // The host decides how often to ask (settings → 设备徽标刷新); the
      // constant here is only the fallback for an older host.
      const pollMs = React.useRef(DEVICE_POLL_CLOSED)
      const load = React.useCallback(async () => {
        const wantDetails = openRef.current === true && Date.now() - detailsAt.current > 15_000
        try {
          const response = await fetch(wantDetails ? `${DEVICES_API}?details=1` : DEVICES_API, { headers: { accept: 'application/json' } })
          if (!response.ok) {
            // A 404 here is the framework's plain-text `not found`, not our
            // JSON — parsing it first produced "Unexpected token 'o'" instead
            // of saying which endpoint failed.
            setState({
              ok: false,
              devices: [],
              details: {},
              preferred: null,
              error: `${tRef.current('error.devices')}（HTTP ${response.status}）`,
            })
            return
          }
          let data
          try {
            data = await response.json()
          } catch {
            setState({
              ok: false,
              devices: [],
              details: {},
              preferred: null,
              error: `${tRef.current('error.devices')}（响应不是 JSON）`,
            })
            return
          }
          const devices = Array.isArray(data.devices) ? data.devices.filter((id) => typeof id === 'string') : []
          const details = {}
          if (Array.isArray(data.details)) {
            for (const entry of data.details) {
              if (entry !== null && typeof entry === 'object' && typeof entry.id === 'string') details[entry.id] = entry
            }
          }
          const preferred = typeof data.preferred === 'string' && devices.includes(data.preferred) ? data.preferred : (devices[0] ?? null)
          const fresh = Array.isArray(data.details) && data.details.length > 0
          if (fresh) detailsAt.current = Date.now()
          if (Number.isFinite(data.pollMs) && data.pollMs >= 5000) pollMs.current = data.pollMs
          setState((prev) => {
            // Without a details fetch, keep the last known values for devices
            // that are still attached, so the popover does not blank out
            // between the cheap id polls.
            const merged = {}
            if (fresh) {
              for (const id of devices) if (details[id]) merged[id] = details[id]
            } else {
              for (const id of devices) if (prev.details[id]) merged[id] = prev.details[id]
            }
            return { ok: data.ok !== false, devices, details: merged, preferred, error: typeof data.error === 'string' ? data.error : null }
          })
        } catch (error) {
          setState({ ok: false, devices: [], details: {}, preferred: null, error: error instanceof Error ? error.message : String(error) })
        }
      }, [])
      React.useEffect(() => {
        openRef.current = open
        load()
        const timer = window.setInterval(load, open ? Math.min(DEVICE_POLL_OPEN, pollMs.current) : pollMs.current)
        return () => window.clearInterval(timer)
      }, [load, open])
      // Making a device the default is a host-side decision (the tool keeps the
      // memory); the badge only asks for it and re-reads the list.
      const remember = React.useCallback(async (id) => {
        try {
          await fetch(PREFERRED_API, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id }),
          })
        } finally {
          await load()
        }
      }, [load])
      return [state, load, remember]
    }

    /**
     * Sidebar-foot badge: a dot for liveness, a count of connected devices and a
     * popover that spells out which ones. The log panel already listed devices
     * inside its own header, but that only helps once the panel is open — the
     * question "is a device still attached" comes up while doing something else.
     * @param {{ t?: (key: string) => string }} props slot props.
     * @returns {object} element.
     */
    function formatGb(mb) {
      if (typeof mb !== 'number' || !Number.isFinite(mb)) return ''
      const gb = mb / 1024
      return gb >= 10 ? String(Math.round(gb)) : gb.toFixed(1)
    }

    function deviceChips(t, info) {
      const chips = []
      if (typeof info.apiVersion === 'number') chips.push(t('devicesApi', { v: info.apiVersion }))
      if (typeof info.batteryLevel === 'number') chips.push(t('devicesBattery', { v: info.batteryLevel }))
      if (typeof info.chargingStatus === 'string' && info.chargingStatus !== '') {
        const status = info.chargingStatus.toLowerCase()
        chips.push(status === 'charging'
          ? t('devicesCharging')
          : (status === 'full'
              ? t('devicesFull')
              : (status === 'discharging' ? t('devicesDischarging') : info.chargingStatus)))
      }
      if (typeof info.batteryTempC === 'number') chips.push(t('devicesTemp', { v: info.batteryTempC }))
      if (typeof info.memoryTotalMb === 'number' && typeof info.memoryAvailableMb === 'number') {
        chips.push(t('devicesMemory', {
          used: formatGb(info.memoryTotalMb - info.memoryAvailableMb),
          total: formatGb(info.memoryTotalMb),
        }))
      }
      if (typeof info.storageUsedPercent === 'number') chips.push(t('devicesStorage', { v: info.storageUsedPercent }))
      return chips
    }

    function DeviceIndicator(props) {
      const t = translator(props.t)
      const wide = props.wide === true
      const [open, setOpen] = React.useState(false)
      const [anchor, setAnchor] = React.useState(null)
      const buttonRef = React.useRef(null)
      const [state, reload, remember] = useDeviceList(open)
      const devices = state.devices
      const details = state.details
      const tone = state.error !== null ? 'error' : (devices.length > 0 ? 'ok' : 'idle')

      const toggle = () => {
        const next = !open
        if (next && buttonRef.current !== null) {
          const rect = buttonRef.current.getBoundingClientRect()
          setAnchor({
            left: Math.max(8, Math.min(rect.left, window.innerWidth - 328)),
            bottom: Math.max(8, window.innerHeight - rect.top + 8),
          })
        }
        setOpen(next)
        if (next) reload()
      }

      React.useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          if (buttonRef.current !== null && !buttonRef.current.contains(event.target)) setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('mousedown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open])

      return h('div', { className: 'hd-host' },
        h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'hd-entry',
          'data-tone': tone,
          'data-wide': wide ? '' : undefined,
          'aria-label': t('devicesEntry'),
          'aria-expanded': open,
          title: t('devicesTitle') + ' · ' + devices.length,
          onClick: toggle,
        },
          h('svg', { className: 'hd-glyph', width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
            h('rect', { x: 4.5, y: 1.5, width: 7, height: 13, rx: 2, stroke: 'currentColor', strokeWidth: 1.2 }),
            h('path', { d: 'M7 12.4h2', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
          ),
          wide ? h('span', { className: 'hd-label' }, t('devicesLabel')) : null,
          h('span', { className: 'hd-pill' }, devices.length > 9 ? '9+' : String(devices.length)),
          h('span', { className: 'hd-dot' }),
        ),
        open && anchor !== null
          ? h('div', { className: 'hd-pop', role: 'dialog', style: { left: anchor.left + 'px', bottom: anchor.bottom + 'px' } },
              h('div', { className: 'hd-pop-head' },
                h('span', { className: 'hd-pop-title' }, t('devicesTitle')),
                h('span', { className: 'hd-pop-count' }, t('devicesCount', { n: devices.length })),
                h('button', {
                  type: 'button',
                  className: 'hd-refresh',
                  title: t('refreshDevices'),
                  'aria-label': t('refreshDevices'),
                  onClick: () => reload(),
                },
                  h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
                    h('path', { d: 'M12.8 8a4.8 4.8 0 1 1-1.5-3.5', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
                    h('path', { d: 'M12.9 2.7v2.6h-2.6', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                  ),
                ),
              ),
              state.error !== null
                ? h('div', { className: 'hd-empty hd-error' }, state.error)
                : (devices.length === 0
                    ? h('div', { className: 'hd-empty' },
                        h('div', { className: 'hd-empty-title' }, t('devicesEmpty')),
                        h('div', { className: 'hd-hint' }, t('devicesHint')),
                      )
                    : h('ul', { className: 'hd-list' }, devices.map((id, index) => {
                        const info = details[id] ?? { id }
                        const chips = deviceChips(t, info)
                        const isPreferred = id === state.preferred
                        return h('li', {
                          key: id,
                          className: isPreferred ? 'hd-item hd-item-default' : 'hd-item',
                          title: isPreferred ? t('devicesPreferred') : t('devicesUseThis'),
                          onClick: isPreferred ? undefined : () => remember(id),
                        },
                          h('div', { className: 'hd-body' },
                            h('div', { className: 'hd-line' },
                              h('span', { className: 'hd-model' }, typeof info.model === 'string' ? info.model : id),
                              typeof info.model === 'string' ? h('span', { className: 'hd-id' }, id) : null,
                              isPreferred ? h('span', { className: 'hd-tag' }, t('devicesPreferred')) : null,
                            ),
                            chips.length > 0 ? h('div', { className: 'hd-chips' }, chips.map((chip, chipIndex) => h('span', { key: chipIndex, className: 'hd-chip' }, chip))) : null,
                            typeof info.osVersion === 'string' ? h('div', { className: 'hd-os' }, info.osVersion) : null,
                          ),
                          h('span', { className: 'hd-state' }, t('devicesConnected')),
                        )
                      }))),
              devices.length > 0 ? h('div', { className: 'hd-foot' }, t('devicesFoot')) : null,
            )
          : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      // Plain-JS render internals exercised by harmony-logs-selftest.mjs; the
      // loader ignores extra plugin fields.
      __test: { Row, toRow, rowText, translator },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'harmony-logs: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, LogsPage))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'harmony-code',
          locale: NS,
        }, CodePage))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          locale: NS,
          label: () => t('panel'),
        }, PanelIcon))

        // ArkTS files opened from the file tree or jumped to from a log line go through
        // dsh-better-sidebar's file-viewer registry. Its editor has no ArkTS grammar, so
        // claim .ets with the same tokenizer the code panel uses.
        const fileViewers = (() => {
          try { return ctx.get?.('betterSidebar') ?? ctx.betterSidebar } catch { return undefined }
        })()
        if (fileViewers && typeof fileViewers.registerFileViewer === 'function') {
          try {
            ctx.effect(() => fileViewers.registerFileViewer({
              id: 'harmony-ets',
              title: () => t('codePanel'),
              exts: ['ets'],
              priority: 20,
              fetchStrategy: 'fsRead',
              component: EtsViewer,
            }), 'harmony: ets file viewer')
          } catch (error) {
            ctx.logger?.warn?.(`harmony ets viewer: ${error.message}`)
          }
        }

        // The code page gets the same treatment: an entry beside the conversation, so
        // reading a stack that points at Index.ets does not require leaving the chat.
        let codeDocked = false
        const codeSidebar = (() => {
          try { return ctx.get?.('betterSidebar') ?? ctx.betterSidebar } catch { return undefined }
        })()
        if (codeSidebar && typeof codeSidebar.registerTab === 'function') {
          try {
            ctx.effect(() => codeSidebar.registerTab({
              id: 'harmony-code',
              title: () => t('codePanel'),
              icon: (size) => CodeTabIcon(typeof size === 'number' ? size : 16),
              component: CodePage,
            }), 'harmony-code: better-sidebar tab')
            codeDocked = true
          } catch (error) {
            ctx.logger?.warn?.(`harmony code better-sidebar tab: ${error.message}`)
          }
        }
        if (!codeDocked) ctx.inject(['sidebarRightTabs'], (tabCtx) => {
          const disposers = []
          try {
            const tabs = tabCtx.sidebarRightTabs
            if (!tabs || typeof tabs.register !== 'function') return
            disposers.push(tabs.register({
              id: 'harmony-code',
              kind: 'harmony-code',
              title: () => t('codePanel'),
              icon: (size) => CodeTabIcon(typeof size === 'number' ? size : 16),
              guide: [{ id: 'harmony-code', order: 50, title: () => t('codePanel') }],
            }))
            disposers.push(tabCtx.slots.inject('sidebar.right.pane.tab', () => tabCtx.slots.register({
              name: 'sidebar.right.pane.tab',
              key: 'harmony-code',
              locale: NS,
            }, CodePage)))
            disposers.push(tabCtx.slots.inject('sidebar.right.pane.tab.title', () => tabCtx.slots.register({
              name: 'sidebar.right.pane.tab.title',
              key: 'harmony-code',
            }, () => t('codePanel'))))
          } catch (error) {
            tabCtx.logger?.warn?.(`harmony code right tab: ${error.message}`)
          }
          return () => {
            for (const dispose of disposers.reverse()) {
              try { dispose?.() } catch { /* already gone */ }
            }
          }
        })

        // Two hosts can dock the log page beside the conversation. dsh-better-sidebar,
        // when installed, owns the richer tab bar and is the nicer place to be; the
        // shell's own sidebarRightTabs is the fallback. Exactly one of them registers,
        // so the same tab never shows up twice.
        let dockedElsewhere = false
        const betterSidebar = (() => {
          try { return ctx.get?.('betterSidebar') ?? ctx.betterSidebar } catch { return undefined }
        })()
        if (betterSidebar && typeof betterSidebar.registerTab === 'function') {
          try {
            ctx.effect(() => betterSidebar.registerTab({
              id: PANEL_ID,
              title: () => t('panel'),
              icon: (size) => LogTabIcon(typeof size === 'number' ? size : 16),
              component: LogsPage,
            }), 'harmony-logs: better-sidebar tab')
            dockedElsewhere = true
            ctx.logger?.info?.('harmony-logs: docked through dsh-better-sidebar')
          } catch (error) {
            ctx.logger?.warn?.(`harmony better-sidebar tab: ${error.message}`)
          }
        }

        // The same log page, docked beside the conversation instead of replacing
        // it: the shell hands out right-side tabs through sidebarRightTabs, and
        // the body plus title are ordinary slot cells keyed by the tab kind.
        if (!dockedElsewhere) ctx.inject(['sidebarRightTabs'], (tabCtx) => {
          const disposers = []
          try {
            const tabs = tabCtx.sidebarRightTabs
            if (!tabs || typeof tabs.register !== 'function') return
            disposers.push(tabs.register({
              id: PANEL_ID,
              kind: PANEL_ID,
              title: () => t('panel'),
              icon: (size) => LogTabIcon(typeof size === 'number' ? size : 16),
              guide: [{ id: PANEL_ID, order: 40, title: () => t('panel') }],
            }))
            disposers.push(tabCtx.slots.inject('sidebar.right.pane.tab', () => tabCtx.slots.register({
              name: 'sidebar.right.pane.tab',
              key: PANEL_ID,
              locale: NS,
            }, LogsPage)))
            disposers.push(tabCtx.slots.inject('sidebar.right.pane.tab.title', () => tabCtx.slots.register({
              name: 'sidebar.right.pane.tab.title',
              key: PANEL_ID,
            }, () => t('panel'))))
          } catch (error) {
            tabCtx.logger?.warn?.(`harmony right tab: ${error.message}`)
          }
          return () => {
            for (const dispose of disposers.reverse()) {
              try { dispose?.() } catch { /* already gone */ }
            }
          }
        })

        // The component tree is a read-only twin of `harmony ui op=tree`: same
        // dump, rendered where the log panel lives so looking at a screen and
        // acting on it do not need a model round trip.
        if (!dockedElsewhere) ctx.inject(['sidebarRightTabs'], (treeCtx) => {
          const disposers = []
          try {
            const tabs = treeCtx.sidebarRightTabs
            if (!tabs || typeof tabs.register !== 'function') return
            disposers.push(tabs.register({
              id: TREE_ID,
              kind: TREE_ID,
              title: () => t('treeTab'),
              icon: (size) => LogTabIcon(typeof size === 'number' ? size : 16),
              guide: [{ id: TREE_ID, order: 60, title: () => t('treeTab') }],
            }))
            disposers.push(treeCtx.slots.inject('sidebar.right.pane.tab', () => treeCtx.slots.register({
              name: 'sidebar.right.pane.tab',
              key: TREE_ID,
              locale: NS,
            }, TreePage)))
            disposers.push(treeCtx.slots.inject('sidebar.right.pane.tab.title', () => treeCtx.slots.register({
              name: 'sidebar.right.pane.tab.title',
              key: TREE_ID,
            }, () => t('treeTab'))))
          } catch (error) {
            treeCtx.logger?.warn?.(`harmony tree tab: ${error.message}`)
          }
          return () => {
            for (const dispose of disposers.reverse()) {
              try { dispose?.() } catch { /* already gone */ }
            }
          }
        })

        // A settings row instead of another panel: these are defaults for later
        // calls, so they belong where people look for defaults.
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'harmony-settings',
          order: 55,
          locale: NS,
          label: () => t('settingsNav'),
        }, SettingsSection))

        // A footer badge rather than another panel entry: the device count has to
        // be visible without opening anything.
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'harmony-devices',
          order: 90,
          locale: NS,
          label: () => t('devicesEntry'),
        }, DeviceIndicator))

      },
    }
  },
})
