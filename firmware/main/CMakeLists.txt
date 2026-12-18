idf_component_register(
    SRCS "main.c" "screen.c" "transcript.c" "pairing.c" "network.c" "microphone.c"
    INCLUDE_DIRS "."
    EMBED_FILES "companions.bin"
)
