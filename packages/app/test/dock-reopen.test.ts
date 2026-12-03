import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'

// Opt in with a separately identified macOS test bundle so the user's notebook stays isolated.
const bundle = process.env.QUIRE_DOCK_TEST_APP
it.runIf(process.platform === 'darwin' && bundle)('reopens the hidden, running Quire window through Launch Services', () => {
  const output = execFileSync('swift', ['-', bundle!], { encoding: 'utf8', input: `
import AppKit
import CoreGraphics
let url = URL(fileURLWithPath: CommandLine.arguments[1])
let id = "app.quire.dock-test"
precondition(Bundle(url: url)?.bundleIdentifier == id && NSRunningApplication.runningApplications(withBundleIdentifier: id).isEmpty)
let ws = NSWorkspace.shared
let previous = ws.frontmostApplication!
func openPanel() {
    ws.openApplication(at: url, configuration: .init()) { _, error in
        if let error { fputs(error.localizedDescription, stderr) }
    }
}
func eventually(_ condition: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(6)
    while Date() < end {
        RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        if condition() { return true }
    }
    return false
}
func visible(_ app: NSRunningApplication) -> Bool {
    let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return windows.contains { ($0[kCGWindowOwnerPID as String] as? Int32) == app.processIdentifier && ($0[kCGWindowLayer as String] as? Int) == 0 }
}
openPanel()
guard eventually({ ws.frontmostApplication?.bundleIdentifier == id }), let panel = ws.frontmostApplication else { fatalError("launch failed") }
func exercise() -> String {
    guard eventually({ visible(panel) }) else { return "initial window missing" }
    previous.activate(options: [])
    guard eventually({ !visible(panel) && !panel.isActive }) else { return "window did not hide on blur" }
    openPanel()
    return eventually({ panel.isActive && visible(panel) }) ? "reopened" : "window stayed hidden"
}
let result = exercise()
panel.terminate()
_ = eventually { panel.isTerminated }
print(result)
` })
  expect(output.trim()).toBe('reopened')
}, 60_000)
