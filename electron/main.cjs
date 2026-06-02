const { app, BrowserWindow, ipcMain, Notification } = require('electron')
const path = require('node:path')
const { spawn } = require('node:child_process')

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL)
const collectorPath = path.join(__dirname, '..', 'scripts', 'collect_status.py')

let mainWindow = null
let timer = null
let lastApprovalNoticeKey = null
let cachedStatus = {
  ok: false,
  error: 'collector not started',
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 148,
    height: 600,
    x: 16,
    y: 16,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    title: 'Codex Status Light',
    frame: false,
    thickFrame: false,
    transparent: true,
    hasShadow: false,
    roundedCorners: false,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

function runCollector() {
  return new Promise((resolve) => {
    const child = spawn('python', [collectorPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUTF8: '1',
      },
    })

    let stdout = ''
    let stderr = ''

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })

    child.on('error', (error) => {
      resolve({
        ok: false,
        error: error.message,
      })
    })

    child.on('close', () => {
      if (!stdout.trim()) {
        resolve({
          ok: false,
          error: stderr.trim() || 'collector returned empty output',
        })
        return
      }

      try {
        resolve(JSON.parse(stdout))
      } catch (error) {
        resolve({
          ok: false,
          error: `collector parse failed: ${error.message}`,
        })
      }
    })
  })
}

function maybeNotifyApproval(status) {
  if (!status.ok || !status.payload?.approvalPending) {
    lastApprovalNoticeKey = null
    return
  }

  const payload = status.payload
  const key = `${payload.thread?.id || 'unknown'}:${payload.updatedAt}`
  if (lastApprovalNoticeKey === key) {
    return
  }

  lastApprovalNoticeKey = key
  if (!Notification.isSupported()) {
    return
  }

  new Notification({
    title: 'Codex 等待审批',
    body: payload.approvalHint || payload.detail,
    silent: false,
  }).show()
}

async function refreshStatus() {
  cachedStatus = await runCollector()
  maybeNotifyApproval(cachedStatus)

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('status:update', cachedStatus)
  }
}

app.whenReady().then(async () => {
  app.setAppUserModelId('codex-status-light')
  createWindow()
  await refreshStatus()
  timer = setInterval(refreshStatus, 2000)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

ipcMain.handle('window:close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.close()
  }
})

ipcMain.handle('status:get', async () => {
  if (!cachedStatus.ok) {
    await refreshStatus()
  }
  return cachedStatus
})
