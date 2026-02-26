# Eye-Guard: Driver Surveillance System

## How to Run

### Option 1: Quick Start (Recommended)
1.  Navigate to the project folder: `c:\A MY WORLD\sheik project\sheik project`
2.  Double-click lines **`start_app.bat`**.
    *   This will automatically start the local server and open the application in Google Chrome.

### Option 2: Manual Start
1.  Open a terminal (Command Prompt or PowerShell) in the project directory.
2.  Run the Python server:
    ```bash
    python server.py
    ```
3.  Open your web browser and go to:
    [http://localhost:8000](http://localhost:8000)

> **Important**: Do not open `index.html` directly (e.g., by double-clicking it). The browser will block camera access and AI modules due to security restrictions on the `file://` protocol. You **must** use the local server.

## Troubleshooting
*   **Camera Permission**: Ensure you allow camera access when prompted by the browser.
*   **Port In Use**: If port 8000 is taken, edit `server.py` to change the `PORT` variable.
