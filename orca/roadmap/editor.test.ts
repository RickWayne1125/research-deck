import { assert, mockEditorHost, test } from 'orca/testing'

test('the editor recovers from an incomplete update and never writes to the file', async () => {
  const host = mockEditorHost({ text: '{"schema":1,"revision":1}' }, { readOnly: true })
  const notice = { hidden: true, textContent: '' }
  const seen: number[] = []
  const doc = { documentElement: {}, getElementById: () => notice }
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  try {
    Object.assign(globalThis, {
      document: doc,
      window: { renderRoadmap: (data: {revision: number}) => seen.push(data.revision) }
    })
    await import('./editor.js')
    await host.flush()
    assert.equal(seen.join(','), '1')
    host.replace('{')
    await host.flush()
    assert.equal(notice.hidden, false)
    host.replace('{"schema":1,"revision":2}')
    await host.flush()
    assert.equal(seen.join(','), '1,2')
    assert.equal(notice.hidden, true)
    assert.equal(host.edits.length, 0)
  } finally {
    host.dispose()
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else Reflect.deleteProperty(globalThis, 'document')
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
