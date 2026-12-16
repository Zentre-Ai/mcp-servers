import os
import sys
import time

sys.path.insert(0,os.path.dirname(sys.argv[1]))
import worker

mode = sys.argv[2]
worker.restrict()
if mode == 'crash':
    os._exit(9)
if mode == 'timeout':
    time.sleep(20)
if mode == 'memory':
    try:
        padding = bytearray(worker.MEMORY + 1024)
        time.sleep(.15)
    except MemoryError:
        os._exit(72)
    os._exit(10)

if mode == 'output':
    print(' ' * (256 * 1024) + '{"notes":[],"text":"valid","truncated":false}')

if mode == 'cancel':
    time.sleep(2.5)
