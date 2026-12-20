idf_component_register(
    SRCS "main.c" "screen.c" "menu_view.c" "menu_art.c" "panel.c" "panel_io.c" "sprites.c" "transcript.c" "pairing.c" "network.c" "controller.c" "microphone.c"
    INCLUDE_DIRS "."
    EMBED_FILES "companions.bin" "button_guides.bin"
)

if(PROMPTY_DISPLAY_PROFILE)
    target_compile_definitions(${COMPONENT_LIB} PRIVATE PROMPTY_DISPLAY_PROFILE=1)
endif()
