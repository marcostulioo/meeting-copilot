"""PROTOTYPE (ticket 30). Serves web/ on localhost (a secure context for getUserMedia) and appends POST /log bodies to a file.
usage: python3 -I serve.py PORT LOGFILE
"""
import http.server
import os
import sys

port, logfile = int(sys.argv[1]), sys.argv[2]
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web"))


class H(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        with open(logfile, "ab") as f:
            f.write(body + b"\n")
        self.send_response(204)
        self.end_headers()

    def log_message(self, *a):
        pass


http.server.ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
