const controls = document.querySelectorAll('.switch button');
for (const button of controls) {
  button.addEventListener('click', () => {
    for (const item of controls) {
      const selected = button === item;
      item.setAttribute('aria-pressed', String(selected));
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    }
  });
}
