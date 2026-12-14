import React from "react";
import Content from "@theme-original/DocItem/Content";
import { useDoc } from "@docusaurus/plugin-content-docs/client";
import ErrorCodeFilter from "@site/src/components/ErrorCodeFilter";

// Wraps the page body. The error-codes page gets a filter box above its index; every other page is unchanged.
// The page is found by its address, which ends in `/error-codes` wherever the page is moved to.
export default function ContentWrapper(props) {
  const { metadata } = useDoc();
  const isErrorCodes = /\/error-codes\/?$/.test(metadata.permalink);
  return (
    <>
      <Content {...props} />
      {isErrorCodes ? <ErrorCodeFilter /> : null}
    </>
  );
}
