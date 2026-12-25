// Receive initial content and external changes from the open document only.
orca.document.onDidChange(({content}) => {
  const notice = document.getElementById('notice')
  try {
    const data = JSON.parse(content.text)
    if (data.schema !== 1) throw new Error('schema')
    document.documentElement.lang = data.lang
    window.renderRoadmap(data)
    notice.hidden = true
  } catch {
    notice.hidden = false
    notice.textContent = 'Invalid roadmap. Check the file. / 无法读取路线图，请检查文件。'
  }
})
