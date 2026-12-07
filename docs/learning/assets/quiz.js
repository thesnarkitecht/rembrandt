// Multiple-choice questions with immediate feedback.
// <div class="q" data-answer="2" data-why="Explanation shown after any choice.">
//   <p>Question</p><button>A</button><button>B</button><button>C</button></div>
// data-answer is the 0-based index of the right button.
for (const q of document.querySelectorAll('.q')) {
  const buttons = [...q.querySelectorAll('button')];
  const right = +q.dataset.answer;
  buttons.forEach((b, i) => b.addEventListener('click', () => {
    b.classList.add(i === right ? 'right' : 'wrong');
    if (i !== right) return;
    buttons.forEach((x) => (x.disabled = true));
    if (q.dataset.why && !q.querySelector('.why')) {
      const p = document.createElement('p');
      p.className = 'why';
      p.textContent = q.dataset.why;
      q.append(p);
    }
  }));
}
