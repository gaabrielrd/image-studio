"""Download the text-only prompt assistant for Frame."""
from install_qwen import install

if __name__ == '__main__':
    install('AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF/resolve/e7a89419e5ef0e888720dd2eca9c7e76fdbfb9a2',
            'Muse-Glimmer-1.5-30B-Uncensored-IQ2_XS.gguf', 'LLM/gguf',
            8713868480, '205230d283b27562125ea803718f3a6ecc609b5d12573546ca17a1153f750717')
