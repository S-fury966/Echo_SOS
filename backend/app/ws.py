"""WebSocket connection manager for dashboard clients."""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import WebSocket


class ConnectionManager:
    """Tracks connected dashboard clients and broadcasts JSON to them."""

    def __init__(self) -> None:
        self._connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket) -> None:
        """Accept a new dashboard connection and track it."""
        await websocket.accept()
        self._connections.append(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        """Stop tracking a connection (safe to call more than once)."""
        if websocket in self._connections:
            self._connections.remove(websocket)

    async def send_json(self, websocket: WebSocket, message: Dict[str, Any]) -> None:
        """Send one JSON message to a single client."""
        await websocket.send_json(message)

    async def broadcast(self, message: Dict[str, Any]) -> None:
        """Send a JSON message to every connected client.

        Any client that errors while sending is dropped.
        """
        dead: List[WebSocket] = []
        for connection in self._connections:
            try:
                await connection.send_json(message)
            except Exception:  # noqa: BLE001 - drop broken sockets
                dead.append(connection)
        for connection in dead:
            self.disconnect(connection)


# Single shared manager instance for the app process.
manager = ConnectionManager()
