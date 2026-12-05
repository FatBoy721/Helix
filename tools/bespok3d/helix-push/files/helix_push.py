"""Forward Moonraker print events to Helix without a dependency on Apprise."""

import logging
import re

from ..common import RequestType


_RELAY = re.compile(
    r"https://us-east1-helix-edba4\.cloudfunctions\.net/relay/v1/events/[A-Za-z0-9_-]{43}"
)
_EVENTS = {
    "complete": ("Print complete", "finished"),
    "error": ("Print failed", "failed"),
    "cancelled": ("Print cancelled", "was cancelled"),
    "paused": ("Print paused", "is paused"),
}


class HelixPush:
    def __init__(self, config):
        self.server = config.get_server()
        self.relay_url = config.get("relay_url")
        if not _RELAY.fullmatch(self.relay_url):
            raise config.error("Invalid Helix relay URL")
        self.server.register_event_handler("job_state:state_changed", self._on_job_state)
        self.server.register_endpoint("/server/helix_push/test", RequestType.POST, self._test)

    async def _deliver(self, event, title, message):
        client = self.server.lookup_component("http_client")
        response = await client.post(
            self.relay_url + "?event=" + event,
            body={"title": title, "message": message},
            connect_timeout=5.0,
            request_timeout=10.0,
        )
        return not response.has_error()

    async def _on_job_state(self, event, previous, current):
        event = str(event)
        if event not in _EVENTS:
            return
        title, action = _EVENTS[event]
        filename = str(current.get("filename") or "Print").split("/")[-1]
        if not await self._deliver(event, title, f"{filename} {action}"):
            logging.warning("Helix Firebase relay did not accept the %s notification", event)

    async def _test(self, request):
        if not await self._deliver("complete", "Helix test", "Firebase push notifications are working."):
            raise self.server.error("Helix Firebase relay did not accept the test", 502)
        return {"ok": True}


def load_component(config):
    return HelixPush(config)
