"""Browser test against the local model catalog and an isolated library."""
import asyncio
import sys
import tempfile
from pathlib import Path

from aiohttp.test_utils import TestServer

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
from server import create_app


async def main():
    with tempfile.TemporaryDirectory(dir=HERE) as temp:
        async with TestServer(create_app(temp)) as server:
            process = await asyncio.create_subprocess_exec(
                'node', str(HERE / 'tests/settings.cjs'), str(server.port))
            return await process.wait()


if __name__ == '__main__':
    sys.exit(asyncio.run(main()))
