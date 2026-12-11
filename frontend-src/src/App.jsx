import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Antenna,
  ArrowUpRight,
  Bell,
  Check,
  ChevronDown,
  CircleDot,
  Clock3,
  Crosshair,
  Gauge,
  History,
  Radio,
  Radar as RadarIcon,
  Ruler,
  ScanLine,
  Settings2,
  Signal,
  SlidersHorizontal,
  Sparkles,
  Target,
  Wifi,
  Zap,
} from 'lucide-react'
import './App.css'

// Served by the backend -> same host. Vite dev / file:// -> backend on 127.0.0.1:8000.
const WS_URL = (typeof location !== 'undefined' && location.protocol.startsWith('http') && location.port === '8000')
  ? `ws://${location.host}/ws/live`
  : 'ws://127.0.0.1:8000/ws/live'
const MIN_ANGLE = 30
const MAX_ANGLE = 150
const MAX_SIGNAL = 1023
const EMPTY_MEASUREMENT = {
  angle: null,
  signal: null,
  peak: null,
  detected: false,
  status: 'NO_DATA',
  scanId: null,
  time: null,
}

const seededMeasurements = [
  { angle: 30, signal: 138 },
  { angle: 38, signal: 151 },
  { angle: 46, signal: 169 },
  { angle: 54, signal: 203 },
  { angle: 62, signal: 223 },
  { angle: 70, signal: 246 },
  { angle: 78, signal: 276 },
  { angle: 86, signal: 302 },
  { angle: 94, signal: 341 },
  { angle: 102, signal: 374 },
  { angle: 110, signal: 402 },
  { angle: 118, signal: 438 },
  { angle: 126, signal: 497 },
  { angle: 134, signal: 562 },
  { angle: 142, signal: 618 },
  { angle: 150, signal: 552 },
]

const navItems = [
  { label: 'Overview', icon: RadarIcon },
  { label: 'Live Monitor', icon: Activity },
  { label: 'Scan History', icon: History },
  { label: 'Events', icon: Bell },
]

function formatTime(date) {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
}

function toMeasurement(payload) {
  if (!payload || typeof payload !== 'object') return null
  const angle = Number(payload.angle)
  const signal = Number(payload.filtered_adc ?? payload.signal)
  if (!Number.isFinite(angle) || !Number.isFinite(signal)) return null

  return {
    angle: Math.round(angle),
    signal: Math.max(0, Math.min(MAX_SIGNAL, Math.round(signal))),
    rawAdc: Number.isFinite(Number(payload.raw_adc)) ? Number(payload.raw_adc) : null,
    filteredAdc: Number.isFinite(Number(payload.filtered_adc)) ? Number(payload.filtered_adc) : null,
    baseline: Number.isFinite(Number(payload.baseline)) ? Number(payload.baseline) : null,
    peak: Number.isFinite(Number(payload.peak ?? payload.strongest_signal)) ? Number(payload.peak ?? payload.strongest_signal) : signal,
    detected: Boolean(payload.detected),
    status: payload.status || (payload.detected ? 'DETECTED' : 'MONITORING'),
    scanId: payload.scan_id || 'LIVE',
    time: payload.timestamp && !Number.isNaN(new Date(payload.timestamp).getTime()) ? new Date(payload.timestamp) : new Date(),
  }
}

function useLiveSocket(enabled, onScannerState, onCommandAck) {
  const [connection, setConnection] = useState('idle')
  const [arduinoConnected, setArduinoConnected] = useState(false)
  const [message, setMessage] = useState(null)
  const socketRef = useRef(null)

  useEffect(() => {
    if (!enabled) {
      setConnection('idle')
      setArduinoConnected(false)
      setMessage(null)
      return undefined
    }

    let isMounted = true
    let socket
    let retryTimer
    const connect = () => {
    try {
      socket = new WebSocket(WS_URL)
      socketRef.current = socket
      socket.onopen = () => isMounted && setConnection('connected')
      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data)
          if (parsed?.type === 'connection') {
            if (isMounted) setArduinoConnected(parsed.arduino_connected === true)
            return
          }
          if (parsed?.type === 'status') {
            if (isMounted && parsed.scanner_state) onScannerState(parsed.scanner_state)
            return
          }
          if (parsed?.type === 'ack') {
            if (isMounted) onCommandAck(parsed)
            return
          }

          const next = toMeasurement(parsed)
          if (next && isMounted) {
            // A measurement is an independent proof that the serial pipeline
            // is delivering real Arduino data, not merely that WS is open.
            setArduinoConnected(true)
            onScannerState('SCANNING')
            setMessage(next)
          }
        } catch {
          // Ignore malformed backend frames without disrupting the dashboard.
        }
      }
      socket.onerror = () => isMounted && setConnection('error')
      socket.onclose = () => {
        if (isMounted) {
          setConnection('disconnected')
          setArduinoConnected(false)
          retryTimer = setTimeout(connect, 2000)
        }
      }
    } catch {
      setConnection('error')
      setArduinoConnected(false)
    }
    }
    connect()

    return () => {
      isMounted = false
      clearTimeout(retryTimer)
      socket?.close()
      socketRef.current = null
    }
  }, [enabled, onCommandAck, onScannerState])

  const sendCommand = useCallback((command) => {
    if (socketRef.current?.readyState !== WebSocket.OPEN) return false
    socketRef.current.send(command)
    return true
  }, [])

  return { connection, arduinoConnected, message, sendCommand }
}

function SectionTitle({ eyebrow, title, action }) {
  return (
    <div className="section-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h2>{title}</h2>
      </div>
      {action}
    </div>
  )
}

function StatusPill({ children, tone = 'neutral', dot = false }) {
  return (
    <span className={`status-pill status-pill--${tone}`}>
      {dot && <span className="status-dot" />}
      {children}
    </span>
  )
}

function RadarDisplay({ measurements, currentAngle, strongestAngle, detected, demoMode }) {
  const size = 580
  const center = 290
  const radius = 234
  const displayAngle = Number.isFinite(currentAngle) ? currentAngle : 90
  const displayStrongest = Number.isFinite(strongestAngle) ? strongestAngle : 90
  const angleToPoint = (angle, distance = radius) => {
    const radians = ((angle - 90) * Math.PI) / 180
    return {
      x: center + Math.cos(radians) * distance,
      y: center + Math.sin(radians) * distance,
    }
  }
  const sweep = angleToPoint(displayAngle, radius - 3)
  const peak = angleToPoint(displayStrongest, 182)
  const arcStart = angleToPoint(MIN_ANGLE, radius)
  const arcEnd = angleToPoint(MAX_ANGLE, radius)
  const arcPath = `M ${arcStart.x} ${arcStart.y} A ${radius} ${radius} 0 0 1 ${arcEnd.x} ${arcEnd.y}`

  return (
    <div className="radar-stage">
      <div className="radar-topline">
        <span className="radar-range"><span className="range-dot" /> LIVE SCAN / 120° SECTOR</span>
        <span className="radar-live"><span className="pulse-dot" /> {demoMode ? 'DEMO SIMULATION' : 'LIVE FEED'}</span>
      </div>
      <div className={`radar ${detected ? 'radar--alert' : ''}`}>
        <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Ultrasonic scan radar visualization">
          <defs>
            <linearGradient id="sweepGradient" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#b8ff37" stopOpacity="0" />
              <stop offset="1" stopColor="#b8ff37" stopOpacity="0.3" />
            </linearGradient>
            <filter id="signalGlow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="5" result="blur" />
              <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
          <circle cx={center} cy={center} r={radius + 10} className="radar-edge" />
          <circle cx={center} cy={center} r={radius} className="radar-ring radar-ring--outer" />
          <circle cx={center} cy={center} r={radius * 0.75} className="radar-ring" />
          <circle cx={center} cy={center} r={radius * 0.5} className="radar-ring" />
          <circle cx={center} cy={center} r={radius * 0.25} className="radar-ring" />
          <path d={arcPath} className="radar-sector" />
          <line x1={center} y1={center - radius} x2={center} y2={center + radius} className="radar-grid" />
          <line x1={center - radius} y1={center} x2={center + radius} y2={center} className="radar-grid" />
          <line x1={center} y1={center} x2={arcStart.x} y2={arcStart.y} className="radar-grid radar-grid--sector" />
          <line x1={center} y1={center} x2={arcEnd.x} y2={arcEnd.y} className="radar-grid radar-grid--sector" />
          <path d={`M ${center} ${center} L ${sweep.x} ${sweep.y}`} className="radar-sweep" />
          <path d={`M ${center} ${center} L ${sweep.x} ${sweep.y} A ${radius - 3} ${radius - 3} 0 0 0 ${angleToPoint(Math.max(MIN_ANGLE, displayAngle - 18), radius - 3).x} ${angleToPoint(Math.max(MIN_ANGLE, displayAngle - 18), radius - 3).y} Z`} fill="url(#sweepGradient)" className="radar-sweep-fill" />
          {measurements.map((point) => {
            const plotted = angleToPoint(point.angle, 50 + (point.signal / MAX_SIGNAL) * 155)
            const size = point.detected ? 5 : point.signal > 300 ? 3.5 : 2.5
            return <circle key={point.angle} cx={plotted.x} cy={plotted.y} r={size} className={`signal-marker ${point.detected ? 'signal-marker--hot' : ''}`} filter={point.detected ? 'url(#signalGlow)' : undefined} />
          })}
          <circle cx={peak.x} cy={peak.y} r="7" className="peak-halo" />
          <circle cx={peak.x} cy={peak.y} r="3.5" className="peak-dot" />
          <circle cx={center} cy={center} r="5" className="radar-center" />
          <circle cx={center} cy={center} r="11" className="radar-center-ring" />
        </svg>
        <div className="radar-label radar-label--top">90°</div>
        <div className="radar-label radar-label--left">30°</div>
        <div className="radar-label radar-label--right">150°</div>
        <div className="radar-label radar-label--bottom">0°</div>
        <div className="radar-center-readout"><strong>{Number.isFinite(currentAngle) ? `${currentAngle}°` : '—'}</strong><span>SCAN ANGLE</span></div>
      </div>
      <div className="radar-footer">
        <span>SECTOR LIMITS <strong>30° — 150°</strong></span>
        <span>PEAK VECTOR <strong>{strongestAngle}°</strong></span>
        <span>NO PHYSICAL RANGE DATA</span>
      </div>
    </div>
  )
}

function MeasurementPanel({ measurement, strongestAngle, peakSignal }) {
  const hasSignal = Number.isFinite(measurement.signal)
  const stats = [
    { icon: Crosshair, label: 'CURRENT ANGLE', value: hasSignal ? `${measurement.angle}°` : '—', accent: true },
    { icon: Signal, label: 'SIGNAL STRENGTH', value: hasSignal ? `${measurement.signal}` : '—', unit: hasSignal ? '/ 1023' : '' },
    { icon: ArrowUpRight, label: 'PEAK SIGNAL', value: Number.isFinite(peakSignal) ? `${peakSignal}` : '—', unit: Number.isFinite(peakSignal) ? 'ADC' : '' },
    { icon: Target, label: 'STRONGEST DIRECTION', value: Number.isFinite(strongestAngle) ? `${strongestAngle}°` : '—', unit: Number.isFinite(strongestAngle) ? 'VECTOR' : '' },
  ]
  return (
    <section className="panel measurement-panel">
      <SectionTitle eyebrow="Telemetry" title="Live measurement" action={<StatusPill tone={measurement.detected ? 'alert' : 'good'} dot>{measurement.detected ? 'SIGNAL DETECTED' : 'MONITORING'}</StatusPill>} />
      <div className="metric-grid">
        {stats.map(({ icon: Icon, label, value, unit, accent }) => (
          <div className={`metric ${accent ? 'metric--accent' : ''}`} key={label}>
            <div className="metric-icon"><Icon size={16} /></div>
            <div className="metric-label">{label}</div>
            <div className="metric-value">{value} <small>{unit}</small></div>
          </div>
        ))}
      </div>
      <div className="signal-meter">
        <div className="meter-heading"><span>ADC SIGNAL LEVEL</span><strong>{measurement.signal} / 1023</strong></div>
        <div className="meter-track"><div className="meter-fill" style={{ width: `${Number.isFinite(measurement.signal) ? (measurement.signal / MAX_SIGNAL) * 100 : 0}%` }} /></div>
        <div className="meter-scale"><span>0</span><span>256</span><span>512</span><span>768</span><span>1023</span></div>
      </div>
    </section>
  )
}

function ConnectionStatus({ testMode, onToggleTest, socketStatus, arduinoConnected, hasMeasurement, scannerState, commandState, demoMode, setDemoMode, onRunScan, onStopScan }) {
  const rows = [
    { icon: Antenna, label: 'ARDUINO UNO', state: demoMode ? 'DEMO MODE' : arduinoConnected ? 'CONNECTED' : 'NOT CONNECTED', tone: demoMode ? 'demo' : arduinoConnected ? 'good' : 'muted' },
    { icon: Wifi, label: 'BACKEND SOCKET', state: demoMode ? 'BYPASSED' : socketStatus === 'connected' ? 'CONNECTED' : socketStatus.toUpperCase(), tone: socketStatus === 'connected' ? 'good' : demoMode ? 'demo' : 'muted' },
    { icon: Radio, label: 'SERIAL DATA', state: demoMode ? 'SIMULATED' : hasMeasurement ? 'RECEIVING' : arduinoConnected ? 'WAITING FOR SCAN' : 'AWAITING DATA', tone: demoMode ? 'demo' : hasMeasurement ? 'good' : 'muted' },
    { icon: ScanLine, label: 'SCANNER STATE', state: demoMode || hasMeasurement ? 'ACTIVE' : 'STANDBY', tone: demoMode || hasMeasurement ? 'good' : 'muted' },
  ]

  return (
    <section className="panel connection-panel">
      <SectionTitle eyebrow="System health" title="Hardware connection" action={<Settings2 size={16} />} />
      <div className="connection-list">
        {rows.map(({ icon: Icon, label, state, tone }) => (
          <div className="connection-row" key={label}>
            <Icon size={16} />
            <span>{label}</span>
            <StatusPill tone={tone} dot>{state}</StatusPill>
          </div>
        ))}
      </div>
      <div className={`mode-switch ${demoMode ? 'mode-switch--demo' : ''}`}>
        <div className="mode-copy"><Sparkles size={15} /><span><strong>{demoMode ? 'DEMO MODE' : 'REAL HARDWARE MODE'}</strong><small>{demoMode ? 'Simulated readings are clearly labelled' : 'Listening to live backend frames'}</small></span></div>
        <button type="button" className="toggle" aria-label="Toggle demo mode" aria-pressed={demoMode} onClick={() => setDemoMode((current) => !current)}><span /></button>
      </div>
      {!demoMode && <div className="scan-controls"><button type="button" className="outline-button run-button" onClick={onRunScan} disabled={!arduinoConnected || socketStatus !== 'connected' || scannerState === 'SCANNING'}><ScanLine size={14} /> RUN SCAN</button><button type="button" className="outline-button" onClick={onStopScan} disabled={!arduinoConnected || scannerState !== 'SCANNING'}>STOP</button><button type="button" className={`outline-button ${testMode ? 'run-button' : ''}`} onClick={onToggleTest} disabled={!arduinoConnected || socketStatus !== 'connected'}><Zap size={14} /> {testMode ? 'TEST MODE: ON (tap to turn off)' : 'TEST BUZZER + LASER'}</button></div>}
      {!demoMode && commandState && <div className="command-status">{commandState}</div>}
      {!demoMode && !arduinoConnected && socketStatus !== 'connected' && <div className="connection-note"><AlertTriangle size={14} /> No fabricated sensor data. Connect the Python backend at <code>{WS_URL}</code>.</div>}
      {!demoMode && arduinoConnected && !hasMeasurement && <div className="connection-note"><Radio size={14} /> Arduino is connected. Waiting for the next complete scan report.</div>}
    </section>
  )
}

function SignalGraph({ measurements, demoMode }) {
  const width = 760
  const height = 190
  const points = measurements.map((item, index) => `${(index / Math.max(1, measurements.length - 1)) * width},${height - (item.signal / MAX_SIGNAL) * 135 - 20}`).join(' ')
  const area = `0,${height} ${points} ${width},${height}`
  return (
    <section className="panel graph-panel">
      <SectionTitle eyebrow="Signal analysis" title="Signal strength by angle" action={<div className="legend"><span><i className="legend-line" /> ADC SIGNAL</span><span><i className="legend-dot" /> DETECTION PEAK</span></div>} />
      <div className="graph-wrap">
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Signal strength by angle line graph">
          {[35, 70, 105, 140].map((y) => <line key={y} x1="0" x2={width} y1={y} y2={y} className="chart-grid" />)}
          <polygon points={area} className="chart-area" />
          <polyline points={points} className="chart-line" />
          {measurements.filter((item) => item.detected).map((item) => {
            const index = measurements.indexOf(item)
            const x = (index / Math.max(1, measurements.length - 1)) * width
            const y = height - (item.signal / MAX_SIGNAL) * 135 - 20
            return <circle key={item.angle} cx={x} cy={y} r="4" className="chart-peak" />
          })}
        </svg>
        <div className="graph-y-labels"><span>1023</span><span>768</span><span>512</span><span>256</span><span>0</span></div>
        <div className="graph-x-labels"><span>30°</span><span>60°</span><span>90°</span><span>120°</span><span>150°</span></div>
      </div>
      <div className="chart-footnote"><span><CircleDot size={12} /> {demoMode ? 'Simulation trace — not hardware data' : 'Live hardware trace'}</span><span>Window: {measurements.length} samples</span></div>
    </section>
  )
}

function ScanHistory({ scans }) {
  return (
    <section className="panel history-panel">
      <SectionTitle eyebrow="Archive" title="Scan history" action={<button className="icon-button" type="button" aria-label="Open scan history"><ArrowUpRight size={16} /></button>} />
      <div className="history-table">
        <div className="table-head"><span>SCAN ID</span><span>PEAK</span><span>DIRECTION</span><span>STATUS</span></div>
        {scans.map((scan) => <div className="table-row" key={scan.id}><span className="mono">{scan.id}</span><strong>{scan.peak} <small>ADC</small></strong><span>{scan.direction}°</span><StatusPill tone={scan.detected ? 'alert' : 'good'}>{scan.detected ? 'DETECTED' : 'CLEAR'}</StatusPill></div>)}
      </div>
    </section>
  )
}

function EventLog({ events }) {
  return (
    <section className="panel event-panel">
      <SectionTitle eyebrow="Operations" title="Detection events" action={<button className="text-button" type="button">VIEW ALL <ArrowUpRight size={13} /></button>} />
      <div className="event-list">
        {events.map((event) => <div className="event-row" key={event.id}><span className={`event-icon event-icon--${event.tone}`}>{event.tone === 'alert' ? <AlertTriangle size={15} /> : <Check size={15} />}</span><div><strong>{event.title}</strong><span>{event.detail}</span></div><time>{event.time}</time></div>)}
      </div>
    </section>
  )
}

function App() {
  const [demoMode, setDemoMode] = useState(false)
  const [activeNav, setActiveNav] = useState('Live Monitor')
  const [current, setCurrent] = useState(EMPTY_MEASUREMENT)
  const [measurements, setMeasurements] = useState([])
  const [scannerState, setScannerState] = useState('STANDBY')
  const [commandState, setCommandState] = useState('')
  const [testMode, setTestMode] = useState(false)
  const [events, setEvents] = useState([
    { id: 'evt-1', title: 'Scan complete — no leak signature', detail: 'Peak remained below detection threshold', tone: 'good', time: '14:42:08' },
    { id: 'evt-2', title: 'Signal threshold crossed', detail: 'Directional peak at 138° / 618 ADC', tone: 'alert', time: '14:41:52' },
    { id: 'evt-3', title: 'Scanner sweep resumed', detail: 'Sector 30° — 150°', tone: 'good', time: '14:41:31' },
  ])
  const handleScannerState = useCallback((state) => { setScannerState(state); if (state === 'STANDBY') setTestMode(false) }, [])
  const handleCommandAck = useCallback((ack) => {
    if (ack.command === 'TEST_ON' || ack.command === 'TEST_OFF') {
      if (ack.accepted) setTestMode(ack.command === 'TEST_ON')
      setCommandState(ack.accepted ? (ack.command === 'TEST_ON' ? 'Test mode ON - buzzer + laser forced ON' : 'Test mode OFF - normal threshold') : 'Test command rejected')
      return
    }
    setCommandState(ack.accepted ? `${ack.command} accepted` : `${ack.command} rejected`)
    if (ack.accepted) setScannerState(ack.command === 'STOP_SCAN' || ack.command === 'PAUSE_SCAN' ? 'STANDBY' : 'SCANNING')
  }, [])
  const { connection, arduinoConnected, message, sendCommand } = useLiveSocket(!demoMode, handleScannerState, handleCommandAck)

  const runScan = useCallback(() => {
    if (demoMode) return
    setCommandState('Sending START_SCAN...')
    if (!sendCommand('START_SCAN')) setCommandState('Backend socket is not ready')
  }, [demoMode, sendCommand])

  const toggleTest = useCallback(() => {
    if (demoMode) return
    if (!sendCommand(testMode ? 'TEST_OFF' : 'TEST_ON')) setCommandState('Backend socket is not ready')
  }, [demoMode, sendCommand, testMode])

  const stopScan = useCallback(() => {
    if (demoMode) return
    setCommandState('Sending STOP_SCAN...')
    if (!sendCommand('STOP_SCAN')) setCommandState('Backend socket is not ready')
  }, [demoMode, sendCommand])

  useEffect(() => {
    if (!demoMode) return undefined

    let tick = 0
    const timer = window.setInterval(() => {
      tick += 1
      const angle = MIN_ANGLE + ((tick * 3) % (MAX_ANGLE - MIN_ANGLE + 1))
      const peakShape = Math.max(0, 1 - Math.abs(angle - 138) / 38)
      const signal = Math.round(150 + peakShape * 470 + Math.sin(tick / 3) * 18)
      const next = { angle, signal, peak: signal, detected: signal > 560, status: signal > 560 ? 'DETECTED' : 'MONITORING', scanId: 'DEMO', time: new Date() }
      setCurrent(next)
      setMeasurements((items) => [...items.slice(-31), next])
    }, 900)
    return () => window.clearInterval(timer)
  }, [demoMode])

  useEffect(() => {
    if (!demoMode) {
      setCurrent(EMPTY_MEASUREMENT)
      setMeasurements([])
    }
  }, [demoMode])

  useEffect(() => {
    if (demoMode || !message) return
    setCurrent(message)
    // keep only the newest reading per angle so the radar/graph show the full 30-150 sweep
    setMeasurements((items) => [...items.filter((i) => i.angle !== message.angle), message].sort((a, b) => a.angle - b.angle))
  }, [message, demoMode])

  useEffect(() => {
    if (demoMode || !message || !message.detected) return
    const event = { id: `${message.time?.getTime?.() || Date.now()}`, title: 'Signal threshold crossed', detail: `Directional peak at ${message.angle}° / ${message.signal} ADC`, tone: 'alert', time: formatTime(message.time || new Date()) }
    setEvents((items) => [event, ...items.filter((item) => item.detail !== event.detail)].slice(0, 4))
  }, [message, demoMode])

  const strongest = useMemo(() => measurements.reduce((best, item) => item.signal > best.signal ? item : best, measurements[0] || EMPTY_MEASUREMENT), [measurements])
  const peakSignal = measurements.length ? measurements.reduce((peak, item) => Math.max(peak, item.signal), 0) : null
  const lastUpdate = current.time ? formatTime(current.time) : '--:--:--'

  const handleReset = useCallback(() => {
    setMeasurements(demoMode ? seededMeasurements : [])
    setCurrent(demoMode ? { ...seededMeasurements[seededMeasurements.length - 1], peak: 618, detected: false, status: 'MONITORING', time: new Date() } : EMPTY_MEASUREMENT)
  }, [demoMode])

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand"><div className="brand-mark"><RadarIcon size={22} /></div><div><strong>SONAR<span>/</span>OPS</strong><small>ULTRASONIC LEAK DETECTION</small></div></div>
        <div className="topbar-meta"><div className="system-state"><span className="pulse-dot" /> SYSTEM NOMINAL</div><div className="topbar-divider" /><div className="utc-clock"><Clock3 size={14} /> UTC {lastUpdate}</div><button className="icon-button top-settings" type="button" aria-label="Settings"><SlidersHorizontal size={17} /></button></div>
      </header>
      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-label">Operations</div>
          <nav>{navItems.map(({ label, icon: Icon }) => <button type="button" key={label} className={`nav-item ${activeNav === label ? 'nav-item--active' : ''}`} onClick={() => setActiveNav(label)}><Icon size={17} /><span>{label}</span>{label === 'Events' && <span className="nav-count">2</span>}</button>)}</nav>
          <div className="sidebar-label sidebar-label--bottom">Workspace</div>
          <nav><button type="button" className="nav-item"><Gauge size={17} /><span>System status</span></button><button type="button" className="nav-item"><Settings2 size={17} /><span>Configuration</span></button></nav>
          <div className="sidebar-footer"><div className="operator-avatar">OP</div><div><strong>Operator console</strong><span>Deck 04 / Bay 2</span></div><ChevronDown size={15} /></div>
        </aside>
        <main className="main-content">
          <div className="page-heading"><div><div className="breadcrumb">FLEET / ACOUSTIC MONITORING / <span>LIVE MONITOR</span></div><h1>Ultrasonic radar</h1><p>Compressed-air leak detection & directional analysis</p></div><div className="heading-actions"><StatusPill tone={demoMode ? 'demo' : connection === 'connected' ? 'good' : 'muted'} dot>{demoMode ? 'DEMO MODE' : connection === 'connected' ? 'REAL HARDWARE' : 'HARDWARE OFFLINE'}</StatusPill><button type="button" className="outline-button" onClick={handleReset}><Ruler size={15} /> RESET SCAN</button></div></div>
          <div className="dashboard-grid">
            <section className="panel radar-panel"><SectionTitle eyebrow="Primary instrument" title="Sector overview" action={<div className="panel-actions"><StatusPill tone="good" dot>SCANNING</StatusPill><button className="icon-button" type="button" aria-label="Radar options"><SlidersHorizontal size={15} /></button></div>} /><RadarDisplay measurements={measurements} currentAngle={current.angle} strongestAngle={strongest.angle} detected={current.detected} demoMode={demoMode} /></section>
            <div className="right-rail"><MeasurementPanel measurement={current} strongestAngle={strongest.angle} peakSignal={peakSignal} /><ConnectionStatus testMode={testMode} onToggleTest={toggleTest} socketStatus={connection} arduinoConnected={arduinoConnected} hasMeasurement={Boolean(message)} scannerState={scannerState} commandState={commandState} demoMode={demoMode} setDemoMode={setDemoMode} onRunScan={runScan} onStopScan={stopScan} /></div>
            <SignalGraph measurements={measurements} demoMode={demoMode} />
            <ScanHistory scans={[{ id: 'SCN-0842', peak: 618, direction: 138, detected: true }, { id: 'SCN-0841', peak: 402, direction: 126, detected: false }, { id: 'SCN-0840', peak: 388, direction: 94, detected: false }]} />
            <EventLog events={events} />
          </div>
          <footer className="app-footer"><span><Zap size={13} /> Sampling at 50 Hz <i /></span><span><Wifi size={13} /> Endpoint <code>{WS_URL}</code></span><span>Last frame <strong>{lastUpdate} UTC</strong></span></footer>
        </main>
      </div>
    </div>
  )
}

export default App
