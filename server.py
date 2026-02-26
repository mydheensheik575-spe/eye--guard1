import http.server
import socketserver
import json
import datetime
import os

PORT = 8000
LOG_FILE = "drowsiness_logs.txt"

class LogHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Add CORS headers to allow cross-origin requests and module imports
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        # Serve static files with proper MIME types
        if self.path == '/':
            self.path = '/index.html'
        return super().do_GET()

    def do_POST(self):
        if self.path == '/log':
            content_length = int(self.headers.get('Content-Length', 0))
            post_data = self.rfile.read(content_length) if content_length > 0 else b''
            
            try:
                data = json.loads(post_data.decode('utf-8')) if post_data else {}
                timestamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                message = data.get('message', 'No message')
                
                log_entry = f"[{timestamp}] {message}\n"
                
                with open(LOG_FILE, "a") as f:
                    f.write(log_entry)
                
                print(f"Logged: {log_entry.strip()}")
                
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({"status": "success"}).encode('utf-8'))
                
            except Exception as e:
                print(f"Error logging: {e}")
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({"status": "error", "message": str(e)}).encode('utf-8'))
        else:
            self.send_error(404, "Not Found")

print(f"Starting server on port {PORT}. Logs will be saved to {LOG_FILE}")
print(f"Open http://localhost:{PORT} in your browser")
with socketserver.TCPServer(("", PORT), LogHandler) as httpd:
    print("Server is running... Press Ctrl+C to stop")
    httpd.serve_forever()
