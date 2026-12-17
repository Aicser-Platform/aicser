import { screenWords } from '../screenWords';

describe('screenWords', () => {
  it("takes the page's own words, the open dialog first, and never what is typed into a field", () => {
    document.title = 'Invoices · Aicser';
    document.body.innerHTML = `
      <main>
        <h1>Invoices</h1>
        <table><thead><tr><th>Customer</th><th>Amount due</th></tr></thead>
          <tbody><tr><td>Angkor Mart</td><td>1,250.00</td></tr></tbody></table>
        <label>Note <input value="my secret draft" /></label>
        <textarea>half a message</textarea>
        <div aria-hidden="true"><h2>Hidden heading</h2></div>
        <span data-voice-term="Sokha Chan">SC</span>
      </main>
      <div role="dialog"><h2>Credit note</h2></div>`;
    const words = screenWords();
    expect(words[0]).toBe('Credit note');
    expect(words).toEqual(expect.arrayContaining(['Invoices', 'Customer', 'Amount due', 'Angkor Mart', 'Note', 'Sokha Chan']));
    expect(words.join(' ')).not.toMatch(/secret|half a message|Hidden heading|1,250/);
  });
});
