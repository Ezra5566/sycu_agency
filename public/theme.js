(function () {
  document.documentElement.classList.add('js')
  try {
    var saved = localStorage.getItem('sycuagent:theme')
    var dark = saved !== 'light'
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  } catch (e) { /* storage unavailable */ }
})()
