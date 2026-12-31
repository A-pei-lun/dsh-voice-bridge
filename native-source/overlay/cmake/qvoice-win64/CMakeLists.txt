cmake_minimum_required(VERSION 3.20)
project(qvoice_win64 VERSION 0.6.0 LANGUAGES C CXX)
if(NOT MINGW OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
    message(FATAL_ERROR "Use the x64 LLVM-MinGW toolchain in build-win64.ps1")
endif()

get_filename_component(ROOT "${CMAKE_CURRENT_LIST_DIR}/../.." ABSOLUTE)
# Keep local checkout paths out of the distributed DLL's assertion strings.
add_compile_options("-ffile-prefix-map=${ROOT}=transcribe.cpp")
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin")
set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(BUILD_SHARED_LIBS ON)
set(TRANSCRIBE_BUILD_SHARED ON)
set(TRANSCRIBE_GGML_BACKEND_DL ON)
set(TRANSCRIBE_BUILD_COMMIT "fcdf11ce-qvoice")

# Only GGML's C interface crosses toolchain boundaries. Compile the upstream
# transcribe target as-is, but reuse the pinned CPU and Vulkan module set.
add_library(ggml INTERFACE)
target_include_directories(ggml INTERFACE "${ROOT}/ggml/include")
target_compile_definitions(ggml INTERFACE GGML_SHARED GGML_BACKEND_SHARED)
foreach(name ggml ggml-base)
    target_link_libraries(ggml INTERFACE "${CMAKE_RUNTIME_OUTPUT_DIRECTORY}/${name}.dll")
endforeach()

function(transcribe_apply_warnings target)
    target_compile_options(${target} PRIVATE -Wall -Wextra -Wshadow -Wpedantic
        -Wno-unused-parameter -Wno-missing-field-initializers)
endfunction()

# Keep the MinGW C++ runtime private to each binary. Do not require PATH edits
# or an installed LLVM toolchain at runtime.
add_link_options(-static -s -Wl,--no-insert-timestamp)
add_subdirectory("${ROOT}/src" src)
target_include_directories(transcribe PUBLIC "${ROOT}/include")
# Clang in GNU mode defines __GNUC__, so the public header would otherwise
# select ELF visibility and let MinGW export every C++ implementation symbol.
target_compile_definitions(transcribe PRIVATE "TRANSCRIBE_API=__declspec(dllexport)")
target_compile_definitions(transcribe INTERFACE "TRANSCRIBE_API=__declspec(dllimport)")
set_target_properties(transcribe PROPERTIES PREFIX "")
add_subdirectory("${ROOT}/examples/common" common)
add_subdirectory("${ROOT}/examples/cli" cli)
