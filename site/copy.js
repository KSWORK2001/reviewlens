// Copy buttons for the install commands. Without JS the buttons stay hidden and a click selects the whole command.
const status = document.getElementById("copied");
for (const button of document.querySelectorAll("[data-copy]")) {
  const code = button.previousElementSibling;
  const command = code.textContent;
  button.hidden = false;
  button.setAttribute("aria-label", `Copy: ${command}`);
  button.addEventListener("click", async () => {
    status.textContent = ""; // cleared first, so the same message is announced again
    try {
      await navigator.clipboard.writeText(command);
      button.textContent = "Copied";
      button.dataset.done = "";
      status.textContent = "Copied to the clipboard.";
    } catch {
      getSelection().selectAllChildren(code);
      button.textContent = "Selected";
      status.textContent = "Couldn’t copy, so the command is selected. Copy it with your keyboard.";
    }
    setTimeout(() => {
      button.textContent = "Copy";
      delete button.dataset.done;
    }, 2000);
  });
}
