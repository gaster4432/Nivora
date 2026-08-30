// DevTools entry - creates Assistant panel
chrome.devtools.panels.create(
  "Assistant",
  "",
  "panel.html",
  (panel) => {
    console.log("[Assistant] Panel created");
    // Listen for selection changes to keep context fresh
    try {
      chrome.devtools.panels.elements.onSelectionChanged.addListener(() => {
        // Inform panel about selection via message passing if needed
        // panel will query $0 directly via inspectedWindow.eval
      });
    } catch(e) {}
  }
);
