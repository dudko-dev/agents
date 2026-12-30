cmake_minimum_required(VERSION 3.14)

set(PROJECT_NAME "dudko_agent_flutter_tts")
project(${PROJECT_NAME} LANGUAGES CXX)

cmake_policy(VERSION 3.14...3.25)

# The library's name is fixed: the app's generated CMake links it by it.
set(PLUGIN_NAME "dudko_agent_flutter_tts_plugin")

add_library(${PLUGIN_NAME} SHARED
  "include/dudko_agent_flutter_tts/dudko_tts_plugin_c_api.h"
  "dudko_tts_plugin.cpp"
  "dudko_tts_plugin.h"
  "dudko_tts_plugin_c_api.cpp"
)
apply_standard_settings(${PLUGIN_NAME})
# C++/WinRT comes with the Windows SDK.
target_compile_features(${PLUGIN_NAME} PRIVATE cxx_std_20)
set_target_properties(${PLUGIN_NAME} PROPERTIES CXX_VISIBILITY_PRESET hidden)
target_compile_definitions(${PLUGIN_NAME} PRIVATE FLUTTER_PLUGIN_IMPL)
target_include_directories(${PLUGIN_NAME} INTERFACE "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_link_libraries(${PLUGIN_NAME} PRIVATE flutter flutter_wrapper_plugin windowsapp)

set(dudko_agent_flutter_tts_bundled_libraries "" PARENT_SCOPE)
