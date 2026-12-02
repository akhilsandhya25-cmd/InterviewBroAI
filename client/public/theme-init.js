(function () {
  try {
    var stored = localStorage.getItem('interviewbro_theme');
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var shouldUseDark =
      stored === 'dark' ||
      !stored ||
      (stored === 'system' && prefersDark);
    if (shouldUseDark) {
      document.documentElement.classList.add('dark');
      document.documentElement.style.colorScheme = 'dark';
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.colorScheme = 'light';
    }
  } catch (e) {}
})();
